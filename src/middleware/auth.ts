import type { Prisma } from '@prisma/client';
import type { Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { hashApiKey } from '../lib/api-keys.js';
import { AppError, forbidden, unauthorized } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';

export interface CompanyUserActor {
    kind: 'user';
    companyId: string;
    userId: string;
    role: 'admin' | 'member';
    emailVerified: boolean;
}

export interface CompanyApiKeyActor {
    kind: 'api-key';
    companyId: string;
    apiKeyId: string;
    maxOrderTotal: Prisma.Decimal | null;
}

/** An MCP client the user connected through OAuth. It acts for that user, within the cap they chose. */
export interface CompanyOAuthActor {
    kind: 'oauth';
    companyId: string;
    userId: string;
    grantId: string;
    maxOrderTotal: Prisma.Decimal | null;
}

/** Anyone who can order on behalf of a company: a logged-in user, an API key or an OAuth-connected agent. */
export type CompanyActor = CompanyUserActor | CompanyApiKeyActor | CompanyOAuthActor;

/** Agents (API keys and OAuth clients) can carry a spending cap per order. People cannot. */
export const agentSpendingCap = (actor: CompanyActor): Prisma.Decimal | null =>
    actor.kind === 'user' ? null : actor.maxOrderTotal;

export interface BakeryActor {
    bakeryId: string;
    status: 'pending' | 'approved' | 'rejected' | 'suspended';
}

export interface PlatformAdminActor {
    adminId: string;
}

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Locals {
            company?: CompanyActor;
            bakery?: BakeryActor;
            platformAdmin?: PlatformAdminActor;
        }
    }
}

const JWT_ISSUER = 'pao-nosso';
/** Separate audiences, so a company token can never be used as an admin token or the other way round */
const COMPANY_AUDIENCE = 'company';
const ADMIN_AUDIENCE = 'platform-admin';
const ADMIN_TOKEN_TTL = '1h';

const companyClaims = z.object({
    sub: z.uuid(),
    companyId: z.uuid(),
    ver: z.number().int().min(0),
});
const adminClaims = z.object({ sub: z.uuid(), ver: z.number().int().min(0) });

/** "Last used" is informative only: write it at most once a minute per key. */
const LAST_USED_EVERY_MS = 60_000;

export function signUserToken(user: { id: string; companyId: string; tokenVersion: number }): string {
    return jwt.sign({ companyId: user.companyId, ver: user.tokenVersion }, env.JWT_SECRET, {
        algorithm: 'HS256',
        issuer: JWT_ISSUER,
        audience: COMPANY_AUDIENCE,
        subject: user.id,
        expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    });
}

export function signAdminToken(admin: { id: string; tokenVersion: number }): string {
    return jwt.sign({ ver: admin.tokenVersion }, env.JWT_SECRET, {
        algorithm: 'HS256',
        issuer: JWT_ISSUER,
        audience: ADMIN_AUDIENCE,
        subject: admin.id,
        expiresIn: ADMIN_TOKEN_TTL,
    });
}

function verifyJwt(token: string, audience: string): unknown {
    try {
        return jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: JWT_ISSUER, audience });
    } catch {
        throw unauthorized('Invalid or expired token.');
    }
}

export function bearerToken(req: Request): string | undefined {
    const [scheme, value] = (req.get('authorization') ?? '').split(' ');
    return scheme?.toLowerCase() === 'bearer' && value ? value : undefined;
}

/** API keys are accepted in X-API-Key or as a bearer token (many MCP clients only send bearer tokens). */
export function apiKeyFrom(req: Request, kind: 'bak' | 'cpk'): string | undefined {
    const candidate = req.get('x-api-key') ?? bearerToken(req);
    return candidate?.startsWith(`${kind}_`) ? candidate : undefined;
}

async function authenticateUser(token: string): Promise<CompanyUserActor> {
    const parsed = companyClaims.safeParse(verifyJwt(token, COMPANY_AUDIENCE));
    if (!parsed.success) throw unauthorized('Invalid or expired token.');
    const claims = parsed.data;

    // The token alone is not enough: deactivated users and companies, logouts and password changes
    // take effect right away, not when the token expires. The role also comes from the database.
    const user = await prisma.companyUser.findFirst({
        where: {
            id: claims.sub,
            companyId: claims.companyId,
            tokenVersion: claims.ver,
            active: true,
            company: { active: true },
        },
        select: { id: true, companyId: true, role: true, emailVerifiedAt: true },
    });
    if (!user) throw unauthorized('Invalid or expired token.');
    return {
        kind: 'user',
        companyId: user.companyId,
        userId: user.id,
        role: user.role,
        emailVerified: user.emailVerifiedAt !== null,
    };
}

export async function authenticateCompanyApiKey(rawKey: string): Promise<CompanyApiKeyActor> {
    const now = new Date();
    const key = await prisma.companyApiKey.findFirst({
        where: {
            keyHash: hashApiKey(rawKey),
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            company: { active: true },
        },
        select: { id: true, companyId: true, maxOrderTotal: true, lastUsedAt: true },
    });
    if (!key) throw unauthorized('Invalid, expired or revoked API key.');

    if (!key.lastUsedAt || now.getTime() - key.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
        prisma.companyApiKey
            .update({ where: { id: key.id }, data: { lastUsedAt: now } })
            .catch((error: unknown) => logger.warn({ err: error }, 'Could not update API key usage'));
    }

    return { kind: 'api-key', companyId: key.companyId, apiKeyId: key.id, maxOrderTotal: key.maxOrderTotal };
}

/**
 * People must confirm their e-mail before they order, invite others or hand access to agents.
 * API keys and OAuth grants can only be created by verified users, so they pass.
 */
export function assertVerifiedEmail(actor: CompanyActor): void {
    if (actor.kind === 'user' && !actor.emailVerified && env.REQUIRE_VERIFIED_EMAIL) {
        throw new AppError(403, 'email_not_verified', 'Confirm your e-mail address first.');
    }
}

/**
 * Company users (JWT). With role "admin", members get 403.
 * API keys never reach these routes: account, team and key management need a person.
 */
export function requireUser(options: { role?: 'admin' } = {}): RequestHandler {
    return async (req, res, next) => {
        const token = bearerToken(req);
        if (!token || token.startsWith('cpk_') || token.startsWith('bak_') || req.get('x-api-key')) {
            throw unauthorized('Log in as a company user. API keys cannot use this route.');
        }
        const actor = await authenticateUser(token);
        if (options.role && actor.role !== options.role) throw forbidden('Only company admins can do this.');
        res.locals.company = actor;
        next();
    };
}

/** Company users (JWT) or company API keys. */
export const requireCompanyActor: RequestHandler = async (req, res, next) => {
    const apiKey = apiKeyFrom(req, 'cpk');
    if (apiKey) {
        res.locals.company = await authenticateCompanyApiKey(apiKey);
        return next();
    }
    const token = bearerToken(req);
    if (!token) throw unauthorized();
    res.locals.company = await authenticateUser(token);
    next();
};

/** Bakeries waiting for approval can already log in to set up their profile and catalog. */
export const requireBakery: RequestHandler = async (req, res, next) => {
    const apiKey = apiKeyFrom(req, 'bak');
    if (!apiKey) throw unauthorized();
    const bakery = await prisma.bakery.findFirst({
        where: { apiKeyHash: hashApiKey(apiKey), active: true },
        select: { id: true, status: true },
    });
    if (!bakery) throw unauthorized('Invalid API key.');
    res.locals.bakery = { bakeryId: bakery.id, status: bakery.status };
    next();
};

export const requirePlatformAdmin: RequestHandler = async (req, res, next) => {
    const token = bearerToken(req);
    if (!token) throw unauthorized();
    const parsed = adminClaims.safeParse(verifyJwt(token, ADMIN_AUDIENCE));
    if (!parsed.success) throw unauthorized('Invalid or expired token.');
    const admin = await prisma.platformAdmin.findFirst({
        where: { id: parsed.data.sub, tokenVersion: parsed.data.ver, active: true },
        select: { id: true },
    });
    if (!admin) throw unauthorized('Invalid or expired token.');
    res.locals.platformAdmin = { adminId: admin.id };
    next();
};

export function userActor(res: Response): CompanyUserActor {
    const actor = res.locals.company;
    if (actor?.kind !== 'user') throw unauthorized();
    return actor;
}

export function companyActor(res: Response): CompanyActor {
    if (!res.locals.company) throw unauthorized();
    return res.locals.company;
}

export function bakeryActor(res: Response): BakeryActor {
    if (!res.locals.bakery) throw unauthorized();
    return res.locals.bakery;
}

export function platformAdminActor(res: Response): PlatformAdminActor {
    if (!res.locals.platformAdmin) throw unauthorized();
    return res.locals.platformAdmin;
}
