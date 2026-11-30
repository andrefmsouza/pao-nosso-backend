import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { generateApiKey, generateWebhookSecret, hashApiKey } from '../../lib/api-keys.js';
import { cnpjSchema } from '../../lib/cnpj.js';
import { conflict, notFound, unprocessable } from '../../lib/errors.js';
import { formatMoney, toMoney } from '../../lib/money.js';
import { prisma } from '../../lib/prisma.js';
import { searchKey } from '../../lib/search.js';
import { fromDateColumn, isoDateSchema, toDateColumn } from '../../lib/time.js';
import { emailSchema, pageMeta, paginationSchema } from '../../lib/validation.js';
import { EVENT_NAMES } from '../webhooks/events.js';
import { assertPublicUrl, UnsafeUrlError, webhookUrlSchema } from '../webhooks/safe-url.js';

const nameSchema = z.string().trim().min(2).max(120);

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

export const bakeryOrdersSchema = paginationSchema.extend({
    deliveryDate: isoDateSchema.optional(),
    response: z.enum(['awaiting', 'accepted', 'rejected']).optional(),
});

/** What the public sees: active bakeries the platform approved. */
const listed: Prisma.BakeryWhereInput = { active: true, status: 'approved' };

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
    status: true,
    statusReason: true,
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

/**
 * Returns the API key and the webhook secret. They are shown only this once.
 * The bakery starts as "pending": it can set up its profile and catalog right away, but nobody
 * sees it or orders from it until a platform admin approves it.
 */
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
            searchName: searchKey(input.name),
            apiKeyHash: hashApiKey(apiKey),
            webhookSecret,
        },
        select: profileSelect,
    });
    return { bakery: { ...bakery, createdAt: bakery.createdAt.toISOString() }, apiKey, webhookSecret };
}

export async function listBakeries({ name, ...pagination }: z.infer<typeof listBakeriesSchema>) {
    const where: Prisma.BakeryWhereInput = {
        ...listed,
        ...(name && { searchName: { contains: searchKey(name) } }),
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
    const bakery = await prisma.bakery.findFirst({ where: { id, ...listed }, select: publicSelect });
    if (!bakery) throw notFound('Bakery');
    return toPublicBakery(bakery);
}

export async function getProfile(bakeryId: string) {
    const bakery = await prisma.bakery.findUniqueOrThrow({ where: { id: bakeryId }, select: profileSelect });
    return { ...bakery, createdAt: bakery.createdAt.toISOString() };
}

export async function updateProfile(bakeryId: string, input: z.infer<typeof updateBakerySchema>) {
    await checkWebhookUrl(input.webhookUrl);
    await prisma.bakery.update({
        where: { id: bakeryId },
        data: { ...input, ...(input.name && { searchName: searchKey(input.name) }) },
    });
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
    { deliveryDate, response, ...pagination }: z.infer<typeof bakeryOrdersSchema>,
) {
    const where: Prisma.OrderWhereInput = {
        fulfillments: { some: { bakeryId, ...(response && { status: response }) } },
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
                cutoffAt: true,
                createdAt: true,
                cancelledAt: true,
                company: { select: { id: true, name: true } },
                fulfillments: {
                    where: { bakeryId },
                    select: { status: true, rejectionReason: true, respondedAt: true },
                },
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
            response: {
                status: order.fulfillments[0]?.status ?? 'awaiting',
                rejectionReason: order.fulfillments[0]?.rejectionReason ?? null,
                respondedAt: order.fulfillments[0]?.respondedAt?.toISOString() ?? null,
                /** Rejections are possible until the cutoff; accepting is possible any time before delivery */
                rejectableUntil: order.cutoffAt.toISOString(),
            },
            items,
            total: formatMoney(total),
            webhookStatus: order.deliveries[0]?.status ?? null,
            createdAt: order.createdAt.toISOString(),
            cancelledAt: order.cancelledAt?.toISOString() ?? null,
        };
    });
    return { data, meta: pageMeta(pagination, total) };
}

export const webhookDeliveriesSchema = paginationSchema.extend({
    status: z.enum(['pending', 'processing', 'delivered', 'failed', 'cancelled']).optional(),
});

const deliverySelect = {
    id: true,
    orderId: true,
    event: true,
    status: true,
    attempts: true,
    nextAttemptAt: true,
    lastAttemptAt: true,
    deliveredAt: true,
    lastResponseStatus: true,
    lastError: true,
    createdAt: true,
} satisfies Prisma.WebhookDeliverySelect;

type DeliveryRow = Prisma.WebhookDeliveryGetPayload<{ select: typeof deliverySelect }>;

/** The bakery sees the error details of its own deliveries, so it can fix its endpoint. */
const toDelivery = (delivery: DeliveryRow) => ({
    id: delivery.id,
    orderId: delivery.orderId,
    event: EVENT_NAMES[delivery.event],
    status: delivery.status,
    attempts: delivery.attempts,
    nextAttemptAt: delivery.status === 'pending' ? delivery.nextAttemptAt.toISOString() : null,
    lastAttemptAt: delivery.lastAttemptAt?.toISOString() ?? null,
    deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
    lastResponseStatus: delivery.lastResponseStatus,
    lastError: delivery.lastError,
    createdAt: delivery.createdAt.toISOString(),
});

export async function listWebhookDeliveries(
    bakeryId: string,
    { status, ...pagination }: z.infer<typeof webhookDeliveriesSchema>,
) {
    const where: Prisma.WebhookDeliveryWhereInput = { bakeryId, ...(status && { status }) };
    const [rows, total] = await prisma.$transaction([
        prisma.webhookDelivery.findMany({
            where,
            select: deliverySelect,
            orderBy: { createdAt: 'desc' },
            skip: (pagination.page - 1) * pagination.pageSize,
            take: pagination.pageSize,
        }),
        prisma.webhookDelivery.count({ where }),
    ]);
    return { data: rows.map(toDelivery), meta: pageMeta(pagination, total) };
}

/**
 * Puts a failed delivery back in the queue with a fresh set of attempts, for example after
 * the bakery fixed its endpoint. Deliveries of cancelled orders are never failed (they are
 * cancelled), so a retried "order.placed" always belongs to a live order.
 */
export async function retryWebhookDelivery(bakeryId: string, deliveryId: string) {
    const { count } = await prisma.webhookDelivery.updateMany({
        where: { id: deliveryId, bakeryId, status: 'failed' },
        data: { status: 'pending', attempts: 0, nextAttemptAt: new Date(), lastError: null, lockedAt: null },
    });
    if (count === 0) {
        const exists = await prisma.webhookDelivery.findFirst({
            where: { id: deliveryId, bakeryId },
            select: { id: true },
        });
        if (!exists) throw notFound('Webhook delivery');
        throw conflict('delivery_not_failed', 'Only failed deliveries can be retried.');
    }
    const delivery = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: deliveryId },
        select: deliverySelect,
    });
    return toDelivery(delivery);
}

export const ownProductsSchema = paginationSchema.extend({ includeInactive: z.stringbool().default(false) });

/** The bakery's own catalog, including products that are not public yet (pending approval) or removed. */
export async function listOwnProducts(
    bakeryId: string,
    { includeInactive, ...pagination }: z.infer<typeof ownProductsSchema>,
) {
    const where: Prisma.ProductWhereInput = { bakeryId, ...(!includeInactive && { active: true }) };
    const [rows, total] = await prisma.$transaction([
        prisma.product.findMany({
            where,
            select: { id: true, name: true, description: true, price: true, unit: true, photoUrl: true, active: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            skip: (pagination.page - 1) * pagination.pageSize,
            take: pagination.pageSize,
        }),
        prisma.product.count({ where }),
    ]);
    return {
        data: rows.map((product) => ({ ...product, price: formatMoney(product.price) })),
        meta: pageMeta(pagination, total),
    };
}
