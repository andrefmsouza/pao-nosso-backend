import type { Prisma } from '@prisma/client';
import type { Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { hashApiKey } from '../lib/api-keys.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';

export interface CompanyUserActor {
    kind: 'user';
    companyId: string;
    userId: string;
    role: 'admin' | 'member';
}

export interface CompanyApiKeyActor {
    kind: 'api-key';
    companyId: string;
    apiKeyId: string;
    maxOrderTotal: Prisma.Decimal | null;
}

/** Anyone who can order on behalf of a company: a logged-in user or an API key (AI agents). */
export type CompanyActor = CompanyUserActor | CompanyApiKeyActor;

export interface BakeryActor {
    bakeryId: string;
}

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Locals {
            company?: CompanyActor;
            bakery?: BakeryActor;
        }
    }
}

const JWT_ISSUER = 'pao-nosso';
const tokenClaims = z.object({
    sub: z.uuid(),
    companyId: z.uuid(),
    role: z.enum(['admin', 'member']),
    ver: z.number().int().min(0),
});

/** "Last used" is informative only: write it at most once a minute per key. */
const LAST_USED_EVERY_MS = 60_000;

export function signUserToken(user: {
    id: string;
    companyId: string;
    role: 'admin' | 'member';
    tokenVersion: number;
}): string {
    return jwt.sign({ companyId: user.companyId, role: user.role, ver: user.tokenVersion }, env.JWT_SECRET, {
        algorithm: 'HS256',
        issuer: JWT_ISSUER,
        subject: user.id,
        expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    });
}

function bearerToken(req: Request): string | undefined {
    const [scheme, value] = (req.get('authorization') ?? '').split(' ');
    return scheme?.toLowerCase() === 'bearer' && value ? value : undefined;
}

/** API keys are accepted in X-API-Key or as a bearer token (many MCP clients only send bearer tokens). */
function apiKeyFrom(req: Request, kind: 'bak' | 'cpk'): string | undefined {
    const candidate = req.get('x-api-key') ?? bearerToken(req);
    return candidate?.startsWith(`${kind}_`) ? candidate : undefined;
}

async function authenticateUser(token: string): Promise<CompanyUserActor> {
    let claims: z.infer<typeof tokenClaims>;
    try {
        claims = tokenClaims.parse(jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: JWT_ISSUER }));
    } catch {
        throw unauthorized('Invalid or expired token.');
    }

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
        select: { id: true, companyId: true, role: true },
    });
    if (!user) throw unauthorized('Invalid or expired token.');
    return { kind: 'user', companyId: user.companyId, userId: user.id, role: user.role };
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

/** Company API keys only. Used by the MCP endpoint, where AI agents connect. */
export const requireCompanyApiKey: RequestHandler = async (req, res, next) => {
    const apiKey = apiKeyFrom(req, 'cpk');
    if (!apiKey) throw unauthorized('Send a company API key (cpk_...) in X-API-Key or as a bearer token.');
    res.locals.company = await authenticateCompanyApiKey(apiKey);
    next();
};

export const requireBakery: RequestHandler = async (req, res, next) => {
    const apiKey = apiKeyFrom(req, 'bak');
    if (!apiKey) throw unauthorized();
    const bakery = await prisma.bakery.findFirst({
        where: { apiKeyHash: hashApiKey(apiKey), active: true },
        select: { id: true },
    });
    if (!bakery) throw unauthorized('Invalid API key.');
    res.locals.bakery = { bakeryId: bakery.id };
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
