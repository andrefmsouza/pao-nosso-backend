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
const tokenClaims = z.object({ sub: z.uuid(), companyId: z.uuid(), role: z.enum(['admin', 'member']) });

export function signUserToken(user: { id: string; companyId: string; role: 'admin' | 'member' }): string {
    return jwt.sign({ companyId: user.companyId, role: user.role }, env.JWT_SECRET, {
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

    // Deactivated users and companies lose access right away, not when the token expires
    const user = await prisma.companyUser.findFirst({
        where: { id: claims.sub, companyId: claims.companyId, active: true, company: { active: true } },
        select: { id: true, companyId: true, role: true },
    });
    if (!user) throw unauthorized('Invalid or expired token.');
    return { kind: 'user', companyId: user.companyId, userId: user.id, role: user.role };
}

export async function authenticateCompanyApiKey(rawKey: string): Promise<CompanyApiKeyActor> {
    const key = await prisma.companyApiKey.findFirst({
        where: { keyHash: hashApiKey(rawKey), revokedAt: null, company: { active: true } },
        select: { id: true, companyId: true, maxOrderTotal: true },
    });
    if (!key) throw unauthorized('Invalid or revoked API key.');

    prisma.companyApiKey
        .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
        .catch((error: unknown) => logger.warn({ err: error }, 'Could not update API key usage'));

    return { kind: 'api-key', companyId: key.companyId, apiKeyId: key.id, maxOrderTotal: key.maxOrderTotal };
}

/** Company users (JWT). With role "admin", members get 403. */
export function requireUser(options: { role?: 'admin' } = {}): RequestHandler {
    return async (req, res, next) => {
        const token = bearerToken(req);
        if (!token || token.startsWith('cpk_') || token.startsWith('bak_')) throw unauthorized();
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

export function companyActor(res: Response): CompanyActor {
    if (!res.locals.company) throw unauthorized();
    return res.locals.company;
}

export function bakeryActor(res: Response): BakeryActor {
    if (!res.locals.bakery) throw unauthorized();
    return res.locals.bakery;
}
