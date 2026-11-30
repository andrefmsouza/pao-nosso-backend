import type { Prisma, UserTokenPurpose } from '@prisma/client';
import { badRequest } from '../../lib/errors.js';
import { generateSecret, hashSecret } from '../../lib/secrets.js';

const HOUR_MS = 3_600_000;

const SETTINGS: Record<UserTokenPurpose, { prefix: string; ttlMs: number }> = {
    verify_email: { prefix: 'ev', ttlMs: 24 * HOUR_MS },
    invitation: { prefix: 'inv', ttlMs: 7 * 24 * HOUR_MS },
    password_reset: { prefix: 'pwr', ttlMs: HOUR_MS },
};

type Db = Pick<Prisma.TransactionClient, 'userToken'>;

/** Creates a single-use token and invalidates the older ones with the same purpose. Returns the raw token. */
export async function issueUserToken(db: Db, userId: string, purpose: UserTokenPurpose): Promise<string> {
    const { prefix, ttlMs } = SETTINGS[purpose];
    const now = new Date();
    await db.userToken.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: now } });
    const raw = generateSecret(prefix);
    await db.userToken.create({
        data: { userId, purpose, tokenHash: hashSecret(raw), expiresAt: new Date(now.getTime() + ttlMs) },
    });
    return raw;
}

/**
 * Marks the token as used and returns its user. The update is the check, so the same token
 * can never be consumed twice, even by concurrent requests.
 */
export async function consumeUserToken(db: Db, raw: string, purpose: UserTokenPurpose): Promise<string> {
    const tokenHash = hashSecret(raw);
    const { count } = await db.userToken.updateMany({
        where: { tokenHash, purpose, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
    });
    if (count === 0) throw badRequest('invalid_token', 'This link is invalid or has expired. Ask for a new one.');
    const token = await db.userToken.findUniqueOrThrow({ where: { tokenHash }, select: { userId: true } });
    return token.userId;
}
