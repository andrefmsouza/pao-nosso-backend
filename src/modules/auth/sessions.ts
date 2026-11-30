import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { unauthorized } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { generateSecret, hashSecret } from '../../lib/secrets.js';
import { signUserToken } from '../../middleware/auth.js';

const DAY_MS = 86_400_000;

type Db = Pick<Prisma.TransactionClient, 'refreshToken' | 'companyUser'>;

interface SessionUser {
    id: string;
    companyId: string;
    tokenVersion: number;
}

/**
 * A short-lived access token (JWT, 15 minutes by default) and a refresh token (opaque, stored as an HMAC).
 * Shaped like an OAuth token response, which most clients already know how to handle.
 */
function sessionResponse(user: SessionUser, refreshToken: string, refreshExpiresAt: Date) {
    const accessToken = signUserToken(user);
    const { exp } = jwt.decode(accessToken) as { exp: number };
    return {
        accessToken,
        tokenType: 'Bearer' as const,
        expiresIn: exp - Math.floor(Date.now() / 1000),
        refreshToken,
        refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
}

export type Session = ReturnType<typeof sessionResponse>;

/** Starts a new login (a new refresh token family). */
export async function startSession(db: Db, user: SessionUser): Promise<Session> {
    const now = Date.now();
    const familyExpiresAt = new Date(now + env.SESSION_MAX_DAYS * DAY_MS);
    const expiresAt = new Date(Math.min(now + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS, familyExpiresAt.getTime()));
    const raw = generateSecret('rt');
    await db.refreshToken.create({
        data: { userId: user.id, familyId: randomUUID(), tokenHash: hashSecret(raw), expiresAt, familyExpiresAt },
    });
    return sessionResponse(user, raw, expiresAt);
}

/**
 * Exchanges a refresh token for a new pair (rotation). A refresh token works once: presenting
 * one that was already used means it leaked, so the whole login is ended (RFC 9700, section 4.14).
 */
export async function refreshSession(rawToken: string): Promise<Session> {
    const invalid = () => unauthorized('Invalid or expired refresh token.');
    const token = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashSecret(rawToken) },
        include: {
            user: {
                select: {
                    id: true,
                    companyId: true,
                    tokenVersion: true,
                    active: true,
                    company: { select: { active: true } },
                },
            },
        },
    });
    if (!token || token.revokedAt) throw invalid();

    if (token.usedAt) {
        await prisma.refreshToken.updateMany({
            where: { familyId: token.familyId, revokedAt: null },
            data: { revokedAt: new Date() },
        });
        logger.warn({ userId: token.userId, familyId: token.familyId }, 'Refresh token reused: session revoked');
        throw invalid();
    }

    const now = new Date();
    if (token.expiresAt <= now || token.familyExpiresAt <= now || !token.user.active || !token.user.company.active) {
        throw invalid();
    }

    return prisma.$transaction(async (tx) => {
        // Only one of two concurrent refreshes with the same token wins
        const { count } = await tx.refreshToken.updateMany({
            where: { id: token.id, usedAt: null, revokedAt: null },
            data: { usedAt: now },
        });
        if (count === 0) throw invalid();

        const expiresAt = new Date(
            Math.min(now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS, token.familyExpiresAt.getTime()),
        );
        const raw = generateSecret('rt');
        await tx.refreshToken.create({
            data: {
                userId: token.userId,
                familyId: token.familyId,
                tokenHash: hashSecret(raw),
                expiresAt,
                familyExpiresAt: token.familyExpiresAt,
            },
        });
        return sessionResponse(token.user, raw, expiresAt);
    });
}

/** Ends every session of a user: access tokens (token version) and refresh tokens. */
export async function revokeAllSessions(db: Db, userId: string): Promise<{ tokenVersion: number }> {
    await db.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return db.companyUser.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
        select: { tokenVersion: true },
    });
}
