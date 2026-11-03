import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { generateApiKey, generateWebhookSecret, hashApiKey } from '../../lib/api-keys.js';
import { cnpjSchema } from '../../lib/cnpj.js';
import { conflict, notFound, unprocessable } from '../../lib/errors.js';
import { formatMoney, toMoney } from '../../lib/money.js';
import { prisma } from '../../lib/prisma.js';
import { fromDateColumn, isoDateSchema, toDateColumn } from '../../lib/time.js';
import { pageMeta, paginationSchema } from '../../lib/validation.js';
import { assertPublicUrl, UnsafeUrlError, webhookUrlSchema } from '../webhooks/safe-url.js';

const nameSchema = z.string().trim().min(2).max(120);
const emailSchema = z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase());

export const registerBakerySchema = z.object({
    name: nameSchema,
    cnpj: cnpjSchema,
    email: emailSchema,
    webhookUrl: webhookUrlSchema.optional(),
});

export const updateBakerySchema = z
    .object({ name: nameSchema, email: emailSchema, webhookUrl: webhookUrlSchema.nullable() })
    .partial()
    .refine((input) => Object.keys(input).length > 0, 'Send at least one field to update.');

export const listBakeriesSchema = paginationSchema.extend({ name: z.string().trim().min(1).max(100).optional() });

export const bakeryOrdersSchema = paginationSchema.extend({ deliveryDate: isoDateSchema.optional() });

const publicSelect = {
    id: true,
    name: true,
    createdAt: true,
    _count: { select: { products: { where: { active: true } } } },
} satisfies Prisma.BakerySelect;

const profileSelect = {
    id: true,
    name: true,
    cnpj: true,
    email: true,
    webhookUrl: true,
    createdAt: true,
} satisfies Prisma.BakerySelect;

type PublicBakeryRow = Prisma.BakeryGetPayload<{ select: typeof publicSelect }>;

/** Public data only: no e-mail, CNPJ or webhook URL. */
const toPublicBakery = (bakery: PublicBakeryRow) => ({
    id: bakery.id,
    name: bakery.name,
    productCount: bakery._count.products,
    createdAt: bakery.createdAt.toISOString(),
});

async function checkWebhookUrl(url: string | null | undefined): Promise<void> {
    if (!url) return;
    try {
        await assertPublicUrl(new URL(url), env.WEBHOOK_ALLOW_PRIVATE_URLS);
    } catch (error) {
        if (error instanceof UnsafeUrlError) throw unprocessable('unsafe_webhook_url', error.message);
        throw error;
    }
}

/** Returns the API key and the webhook secret. They are shown only this once. */
export async function registerBakery(input: z.infer<typeof registerBakerySchema>) {
    await checkWebhookUrl(input.webhookUrl);

    const existing = await prisma.bakery.findFirst({
        where: { OR: [{ cnpj: input.cnpj }, { email: input.email }] },
        select: { id: true },
    });
    if (existing) throw conflict('bakery_exists', 'A bakery with this CNPJ or e-mail already exists.');

    const apiKey = generateApiKey('bak');
    const webhookSecret = generateWebhookSecret();
    const bakery = await prisma.bakery.create({
        data: {
            name: input.name,
            cnpj: input.cnpj,
            email: input.email,
            webhookUrl: input.webhookUrl ?? null,
            apiKeyHash: hashApiKey(apiKey),
            webhookSecret,
        },
        select: profileSelect,
    });
    return { bakery: { ...bakery, createdAt: bakery.createdAt.toISOString() }, apiKey, webhookSecret };
}

export async function listBakeries({ name, ...pagination }: z.infer<typeof listBakeriesSchema>) {
    const where: Prisma.BakeryWhereInput = {
        active: true,
        ...(name && { name: { contains: name, mode: 'insensitive' } }),
    };
    const [rows, total] = await prisma.$transaction([
        prisma.bakery.findMany({
            where,
            select: publicSelect,
            orderBy: { name: 'asc' },
            skip: (pagination.page - 1) * pagination.pageSize,
            take: pagination.pageSize,
        }),
        prisma.bakery.count({ where }),
    ]);
    return { data: rows.map(toPublicBakery), meta: pageMeta(pagination, total) };
}

export async function getBakery(id: string) {
    const bakery = await prisma.bakery.findFirst({ where: { id, active: true }, select: publicSelect });
    if (!bakery) throw notFound('Bakery');
    return toPublicBakery(bakery);
}

export async function getProfile(bakeryId: string) {
    const bakery = await prisma.bakery.findUniqueOrThrow({ where: { id: bakeryId }, select: profileSelect });
    return { ...bakery, createdAt: bakery.createdAt.toISOString() };
}

export async function updateProfile(bakeryId: string, input: z.infer<typeof updateBakerySchema>) {
    await checkWebhookUrl(input.webhookUrl);
    await prisma.bakery.update({ where: { id: bakeryId }, data: input });
    return getProfile(bakeryId);
}

export async function deactivateBakery(bakeryId: string): Promise<void> {
    await prisma.bakery.update({ where: { id: bakeryId }, data: { active: false } });
}

/** The old key stops working immediately. */
export async function rotateApiKey(bakeryId: string) {
    const apiKey = generateApiKey('bak');
    await prisma.bakery.update({ where: { id: bakeryId }, data: { apiKeyHash: hashApiKey(apiKey) } });
    return { apiKey };
}

export async function rotateWebhookSecret(bakeryId: string) {
    const webhookSecret = generateWebhookSecret();
    await prisma.bakery.update({ where: { id: bakeryId }, data: { webhookSecret } });
    return { webhookSecret };
}

/** Orders that include this bakery's products. Also a fallback for when webhooks fail. */
export async function listBakeryOrders(
    bakeryId: string,
    { deliveryDate, ...pagination }: z.infer<typeof bakeryOrdersSchema>,
) {
    const where: Prisma.OrderWhereInput = {
        items: { some: { bakeryId } },
        ...(deliveryDate && { deliveryDate: toDateColumn(deliveryDate) }),
    };
    const [orders, total] = await prisma.$transaction([
        prisma.order.findMany({
            where,
            orderBy: [{ deliveryDate: 'desc' }, { createdAt: 'desc' }],
            skip: (pagination.page - 1) * pagination.pageSize,
            take: pagination.pageSize,
            select: {
                id: true,
                deliveryDate: true,
                status: true,
                createdAt: true,
                cancelledAt: true,
                company: { select: { id: true, name: true } },
                items: {
                    where: { bakeryId },
                    select: { productId: true, productName: true, unit: true, quantity: true, unitPrice: true },
                },
                deliveries: { where: { bakeryId, event: 'order_placed' }, select: { status: true } },
            },
        }),
        prisma.order.count({ where }),
    ]);

    const data = orders.map((order) => {
        const items = order.items.map((item) => ({
            productId: item.productId,
            name: item.productName,
            unit: item.unit,
            quantity: item.quantity,
            unitPrice: formatMoney(item.unitPrice),
            subtotal: formatMoney(item.unitPrice.mul(item.quantity)),
        }));
        const total = order.items.reduce((sum, item) => sum.add(item.unitPrice.mul(item.quantity)), toMoney(0));
        return {
            id: order.id,
            deliveryDate: fromDateColumn(order.deliveryDate),
            cancelled: order.status === 'cancelled',
            company: order.company,
            items,
            total: formatMoney(total),
            webhookStatus: order.deliveries[0]?.status ?? null,
            createdAt: order.createdAt.toISOString(),
            cancelledAt: order.cancelledAt?.toISOString() ?? null,
        };
    });
    return { data, meta: pageMeta(pagination, total) };
}
