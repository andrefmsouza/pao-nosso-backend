import type { Prisma } from '@prisma/client';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import {
    InvalidGrantError,
    InvalidTargetError,
    InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type {
    OAuthClientInformationFull,
    OAuthTokenRevocationRequest,
    OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Response } from 'express';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { generateSecret, hashSecret } from '../../lib/secrets.js';
import type { CompanyOAuthActor } from '../../middleware/auth.js';

const MINUTE_MS = 60_000;
const ACCESS_TOKEN_TTL_MS = 60 * MINUTE_MS;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * MINUTE_MS;
/** Time the user has to log in and approve on the consent screen */
export const CONSENT_TTL_MS = 10 * MINUTE_MS;
/** Authorization codes are exchanged right after the redirect */
export const CODE_TTL_MS = 2 * MINUTE_MS;

/** The MCP endpoint is the only resource these tokens are good for (RFC 8707 audience binding). */
export const mcpResourceUrl = () => new URL('/mcp', env.PUBLIC_URL);

type Db = Pick<Prisma.TransactionClient, 'oAuthToken'>;

async function issueTokens(db: Db, grantId: string, resource: string): Promise<OAuthTokens> {
    const now = Date.now();
    const accessToken = generateSecret('mat');
    const refreshToken = generateSecret('mrt');
    await db.oAuthToken.createMany({
        data: [
            {
                grantId,
                kind: 'access',
                tokenHash: hashSecret(accessToken),
                resource,
                expiresAt: new Date(now + ACCESS_TOKEN_TTL_MS),
            },
            {
                grantId,
                kind: 'refresh',
                tokenHash: hashSecret(refreshToken),
                resource,
                expiresAt: new Date(now + REFRESH_TOKEN_TTL_MS),
            },
        ],
    });
    return {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_MS / 1000,
        refresh_token: refreshToken,
        scope: 'orders',
    };
}

/** Ends a connection: the grant and every token issued for it. */
export async function revokeGrant(db: Pick<Prisma.TransactionClient, 'oAuthGrant' | 'oAuthToken'>, grantId: string) {
    const now = new Date();
    await db.oAuthGrant.updateMany({ where: { id: grantId, revokedAt: null }, data: { revokedAt: now } });
    await db.oAuthToken.updateMany({ where: { grantId, revokedAt: null }, data: { revokedAt: now } });
}

/**
 * Dynamic client registration (RFC 7591). Every client is registered as a public client:
 * MCP clients run on people's machines and cannot keep a secret, and PKCE protects the code
 * exchange. That way no client secret is ever stored.
 */
const clientsStore: OAuthRegisteredClientsStore = {
    async getClient(clientId) {
        const client = await prisma.oAuthClient.findUnique({ where: { id: clientId }, select: { metadata: true } });
        return client ? (client.metadata as unknown as OAuthClientInformationFull) : undefined;
    },

    async registerClient(client) {
        const info = JSON.parse(
            JSON.stringify({
                ...client,
                client_secret: undefined,
                client_secret_expires_at: undefined,
                token_endpoint_auth_method: 'none',
            }),
        ) as OAuthClientInformationFull;
        await prisma.oAuthClient.create({
            data: {
                id: info.client_id,
                name: info.client_name?.slice(0, 200) ?? null,
                metadata: info as unknown as Prisma.InputJsonValue,
            },
        });
        return info;
    },
};

export const oauthProvider: OAuthServerProvider = {
    get clientsStore() {
        return clientsStore;
    },

    /** Saves the request and sends the browser to the consent screen, where the user logs in and decides. */
    async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
        const resource = mcpResourceUrl();
        if (params.resource && params.resource.href !== resource.href) {
            throw new InvalidTargetError(`This server only issues tokens for ${resource.href}.`);
        }
        const request = await prisma.oAuthAuthorization.create({
            data: {
                clientId: client.client_id,
                redirectUri: params.redirectUri,
                codeChallenge: params.codeChallenge,
                state: params.state ?? null,
                resource: resource.href,
                expiresAt: new Date(Date.now() + CONSENT_TTL_MS),
            },
            select: { id: true },
        });
        res.redirect(302, `/oauth/consent?request=${request.id}`);
    },

    /** Called first by the token endpoint, to check PKCE. */
    async challengeForAuthorizationCode(client, authorizationCode) {
        const authorization = await prisma.oAuthAuthorization.findFirst({
            where: { codeHash: hashSecret(authorizationCode), clientId: client.client_id },
            select: { codeChallenge: true, usedAt: true, expiresAt: true, grantId: true },
        });
        if (authorization?.usedAt && authorization.grantId) {
            // A code used twice was probably intercepted: revoke what the first use produced (RFC 6749, 4.1.2)
            const grantId = authorization.grantId;
            await prisma.$transaction((tx) => revokeGrant(tx, grantId));
        }
        if (!authorization || authorization.usedAt || authorization.expiresAt <= new Date()) {
            throw new InvalidGrantError('Invalid or expired authorization code.');
        }
        return authorization.codeChallenge;
    },

    async exchangeAuthorizationCode(client, authorizationCode, _codeVerifier, redirectUri) {
        const codeHash = hashSecret(authorizationCode);
        return prisma.$transaction(async (tx) => {
            const { count } = await tx.oAuthAuthorization.updateMany({
                where: { codeHash, clientId: client.client_id, usedAt: null, expiresAt: { gt: new Date() } },
                data: { usedAt: new Date() },
            });
            const authorization = await tx.oAuthAuthorization.findUnique({
                where: { codeHash },
                select: { grantId: true, redirectUri: true, resource: true },
            });
            if (count === 0 || !authorization?.grantId) throw new InvalidGrantError('Invalid authorization code.');
            if (redirectUri && redirectUri !== authorization.redirectUri) {
                throw new InvalidGrantError('redirect_uri does not match the authorization request.');
            }
            return issueTokens(tx, authorization.grantId, authorization.resource ?? mcpResourceUrl().href);
        });
    },

    /** Rotation with reuse detection, as for company refresh tokens. */
    async exchangeRefreshToken(client, refreshToken) {
        const tokenHash = hashSecret(refreshToken);
        const reused = await prisma.oAuthToken.findFirst({
            where: { tokenHash, kind: 'refresh', usedAt: { not: null }, grant: { clientId: client.client_id } },
            select: { grantId: true },
        });
        if (reused) {
            await prisma.$transaction((tx) => revokeGrant(tx, reused.grantId));
            throw new InvalidGrantError('Refresh token reused. The connection was revoked.');
        }
        return prisma.$transaction(async (tx) => {
            const token = await tx.oAuthToken.findUnique({
                where: { tokenHash },
                select: {
                    id: true,
                    kind: true,
                    usedAt: true,
                    revokedAt: true,
                    expiresAt: true,
                    resource: true,
                    grant: { select: { id: true, clientId: true, revokedAt: true } },
                },
            });
            if (!token || token.kind !== 'refresh' || token.grant.clientId !== client.client_id) {
                throw new InvalidGrantError('Invalid refresh token.');
            }
            if (token.revokedAt || token.grant.revokedAt || token.expiresAt <= new Date()) {
                throw new InvalidGrantError('Invalid refresh token.');
            }
            const { count } = await tx.oAuthToken.updateMany({
                where: { id: token.id, usedAt: null },
                data: { usedAt: new Date() },
            });
            if (count === 0) throw new InvalidGrantError('Invalid refresh token.');
            return issueTokens(tx, token.grant.id, token.resource ?? mcpResourceUrl().href);
        });
    },

    async verifyAccessToken(token: string): Promise<AuthInfo> {
        const actor = await authenticateOAuthToken(token);
        return { token, clientId: actor.clientId, scopes: ['orders'], extra: { actor: actor.actor } };
    },

    /** RFC 7009. Revoking any token ends the whole connection: the client is signing out. */
    async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest) {
        const token = await prisma.oAuthToken.findUnique({
            where: { tokenHash: hashSecret(request.token) },
            select: { grant: { select: { id: true, clientId: true } } },
        });
        if (token && token.grant.clientId === client.client_id) {
            await prisma.$transaction((tx) => revokeGrant(tx, token.grant.id));
        }
    },
};

/** Resolves an MCP access token to the company actor it stands for. */
export async function authenticateOAuthToken(raw: string): Promise<{ clientId: string; actor: CompanyOAuthActor }> {
    const now = new Date();
    const token = await prisma.oAuthToken.findUnique({
        where: { tokenHash: hashSecret(raw) },
        select: {
            kind: true,
            revokedAt: true,
            expiresAt: true,
            resource: true,
            grant: {
                select: {
                    id: true,
                    clientId: true,
                    revokedAt: true,
                    maxOrderTotal: true,
                    lastUsedAt: true,
                    user: {
                        select: { id: true, companyId: true, active: true, company: { select: { active: true } } },
                    },
                },
            },
        },
    });
    const { grant } = token ?? {};
    if (
        !token ||
        !grant ||
        token.kind !== 'access' ||
        token.revokedAt ||
        token.expiresAt <= now ||
        grant.revokedAt ||
        !grant.user.active ||
        !grant.user.company.active ||
        token.resource !== mcpResourceUrl().href
    ) {
        throw new InvalidTokenError('Invalid or expired access token.');
    }

    if (!grant.lastUsedAt || now.getTime() - grant.lastUsedAt.getTime() > MINUTE_MS) {
        prisma.oAuthGrant.update({ where: { id: grant.id }, data: { lastUsedAt: now } }).catch(() => undefined);
    }
    return {
        clientId: grant.clientId,
        actor: {
            kind: 'oauth',
            companyId: grant.user.companyId,
            userId: grant.user.id,
            grantId: grant.id,
            maxOrderTotal: grant.maxOrderTotal,
        },
    };
}
