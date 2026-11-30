import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { apiKeyPrefix, generateApiKey, hashApiKey } from '../../lib/api-keys.js';
import { conflict, notFound } from '../../lib/errors.js';
import { formatMoney, moneySchema } from '../../lib/money.js';
import { prisma } from '../../lib/prisma.js';
import { assertVerifiedEmail, type CompanyUserActor } from '../../middleware/auth.js';
import { confirmPassword } from '../auth/auth.service.js';
import { emails, queueEmail } from '../emails/emails.service.js';

export const MAX_ACTIVE_KEYS = 10;

export const createApiKeySchema = z.object({
    label: z.string().trim().min(1).max(100),
    /** Spending cap for each order placed with this key, e.g. by an AI agent */
    maxOrderTotal: moneySchema.nullable().optional(),
    expiresInDays: z.number().int().min(1).max(730).default(365),
    /** A leaked JWT alone must not be enough to mint a long-lived credential */
    password: z.string().min(1).max(128),
});

const activeKey = (now: Date): Prisma.CompanyApiKeyWhereInput => ({
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

const keySelect = {
    id: true,
    label: true,
    keyPrefix: true,
    maxOrderTotal: true,
    createdAt: true,
    expiresAt: true,
    lastUsedAt: true,
} satisfies Prisma.CompanyApiKeySelect;

type KeyRow = Prisma.CompanyApiKeyGetPayload<{ select: typeof keySelect }>;

const toApiKey = (key: KeyRow) => ({
    ...key,
    maxOrderTotal: key.maxOrderTotal ? formatMoney(key.maxOrderTotal) : null,
    createdAt: key.createdAt.toISOString(),
    expiresAt: key.expiresAt?.toISOString() ?? null,
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
});

/** The raw key is returned only here. The database keeps its hash. */
export async function createApiKey(actor: CompanyUserActor, input: z.infer<typeof createApiKeySchema>) {
    assertVerifiedEmail(actor);
    await confirmPassword(actor, input.password);

    const now = new Date();
    const rawKey = generateApiKey('cpk');
    const key = await prisma.$transaction(async (tx) => {
        // Lock the company row so two requests cannot both pass the limit check
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${actor.companyId}::uuid FOR UPDATE`;
        const active = await tx.companyApiKey.count({ where: { companyId: actor.companyId, ...activeKey(now) } });
        if (active >= MAX_ACTIVE_KEYS) {
            throw conflict(
                'too_many_api_keys',
                `A company can have up to ${MAX_ACTIVE_KEYS} active keys. Revoke one first.`,
            );
        }
        const key = await tx.companyApiKey.create({
            data: {
                companyId: actor.companyId,
                label: input.label,
                keyPrefix: apiKeyPrefix(rawKey),
                keyHash: hashApiKey(rawKey),
                maxOrderTotal: input.maxOrderTotal ?? null,
                expiresAt: new Date(now.getTime() + input.expiresInDays * 86_400_000),
            },
            select: keySelect,
        });
        // The owner hears about every new key, so a stolen session cannot quietly mint one
        const user = await tx.companyUser.findUniqueOrThrow({
            where: { id: actor.userId },
            select: { name: true, email: true },
        });
        await queueEmail(
            tx,
            emails.apiKeyCreated(user.email, user.name, key.label, key.keyPrefix, key.expiresAt ?? now),
        );
        return key;
    });
    return { ...toApiKey(key), key: rawKey };
}

/** Active keys only: revoked and expired keys are not listed. */
export async function listApiKeys(companyId: string) {
    const keys = await prisma.companyApiKey.findMany({
        where: { companyId, ...activeKey(new Date()) },
        select: keySelect,
        orderBy: { createdAt: 'desc' },
    });
    return keys.map(toApiKey);
}

export async function revokeApiKey(companyId: string, id: string): Promise<void> {
    const { count } = await prisma.companyApiKey.updateMany({
        where: { id, companyId, revokedAt: null },
        data: { revokedAt: new Date() },
    });
    if (count === 0) throw notFound('API key');
}
