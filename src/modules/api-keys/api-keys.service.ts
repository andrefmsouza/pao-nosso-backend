import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { apiKeyPrefix, generateApiKey, hashApiKey } from '../../lib/api-keys.js';
import { notFound } from '../../lib/errors.js';
import { formatMoney, moneySchema } from '../../lib/money.js';
import { prisma } from '../../lib/prisma.js';

export const createApiKeySchema = z.object({
    label: z.string().trim().min(1).max(100),
    /** Spending cap for each order placed with this key, e.g. by an AI agent */
    maxOrderTotal: moneySchema.nullable().optional(),
});

const keySelect = {
    id: true,
    label: true,
    keyPrefix: true,
    maxOrderTotal: true,
    createdAt: true,
    lastUsedAt: true,
} satisfies Prisma.CompanyApiKeySelect;

type KeyRow = Prisma.CompanyApiKeyGetPayload<{ select: typeof keySelect }>;

const toApiKey = (key: KeyRow) => ({
    ...key,
    maxOrderTotal: key.maxOrderTotal ? formatMoney(key.maxOrderTotal) : null,
    createdAt: key.createdAt.toISOString(),
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
});

/** The raw key is returned only here. The database keeps its hash. */
export async function createApiKey(companyId: string, input: z.infer<typeof createApiKeySchema>) {
    const rawKey = generateApiKey('cpk');
    const key = await prisma.companyApiKey.create({
        data: {
            companyId,
            label: input.label,
            keyPrefix: apiKeyPrefix(rawKey),
            keyHash: hashApiKey(rawKey),
            maxOrderTotal: input.maxOrderTotal ?? null,
        },
        select: keySelect,
    });
    return { ...toApiKey(key), key: rawKey };
}

export async function listApiKeys(companyId: string) {
    const keys = await prisma.companyApiKey.findMany({
        where: { companyId, revokedAt: null },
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
