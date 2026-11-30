import { Prisma, type PlacedVia } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { badRequest, conflict, notFound, unprocessable } from '../../lib/errors.js';
import { formatMoney, toMoney } from '../../lib/money.js';
import { prisma } from '../../lib/prisma.js';
import { addDays, dateInZone, fromDateColumn, isoDateSchema, toDateColumn, zonedTimeToUtc } from '../../lib/time.js';
import { pageMeta, paginationSchema } from '../../lib/validation.js';
import { agentSpendingCap, assertVerifiedEmail, type CompanyActor } from '../../middleware/auth.js';
import { emails, queueEmail } from '../emails/emails.service.js';
import { available } from '../products/products.service.js';
import { EVENT_NAMES, orderCancelledPayload, orderPlacedPayload, type OrderLine } from '../webhooks/events.js';

export const MAX_DAYS_AHEAD = 30;

export const placeOrderSchema = z.object({
    deliveryDate: isoDateSchema,
    items: z
        .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(1000) }))
        .min(1)
        .max(50),
});

export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;

export const listOrdersSchema = paginationSchema.extend({
    status: z.enum(['pending', 'confirmed', 'partial', 'failed', 'cancelled']).optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
});

const idempotencyKeySchema = z
    .string()
    .min(1)
    .max(255)
    .regex(/^[\x21-\x7E]+$/);

export function parseIdempotencyKey(value: string | undefined): string | undefined {
    if (value === undefined) return undefined;
    const result = idempotencyKeySchema.safeParse(value);
    if (!result.success) {
        throw badRequest('invalid_idempotency_key', 'Idempotency-Key must be 1 to 255 printable ASCII characters.');
    }
    return result.data;
}

const orderSelect = {
    id: true,
    status: true,
    deliveryDate: true,
    cutoffAt: true,
    placedVia: true,
    total: true,
    createdAt: true,
    cancelledAt: true,
    items: {
        select: {
            productId: true,
            productName: true,
            unit: true,
            quantity: true,
            unitPrice: true,
            bakery: { select: { id: true, name: true } },
        },
    },
    fulfillments: {
        select: {
            status: true,
            subtotal: true,
            rejectionReason: true,
            respondedAt: true,
            bakery: { select: { id: true, name: true } },
        },
    },
    deliveries: {
        select: {
            event: true,
            status: true,
            attempts: true,
            nextAttemptAt: true,
            deliveredAt: true,
            lastResponseStatus: true,
            bakery: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'asc' },
    },
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

function toOrder(order: OrderRow) {
    return {
        id: order.id,
        status: order.status,
        deliveryDate: fromDateColumn(order.deliveryDate),
        cutoffAt: order.cutoffAt.toISOString(),
        placedVia: order.placedVia,
        total: formatMoney(order.total),
        items: order.items.map((item) => ({
            productId: item.productId,
            name: item.productName,
            unit: item.unit,
            quantity: item.quantity,
            unitPrice: formatMoney(item.unitPrice),
            subtotal: formatMoney(item.unitPrice.mul(item.quantity)),
            bakery: item.bakery,
        })),
        // Each bakery's answer to its part. A rejected part will not be delivered: order it elsewhere.
        bakeries: order.fulfillments.map((fulfillment) => ({
            bakery: fulfillment.bakery,
            status: fulfillment.status,
            subtotal: formatMoney(fulfillment.subtotal),
            rejectionReason: fulfillment.rejectionReason,
            respondedAt: fulfillment.respondedAt?.toISOString() ?? null,
        })),
        // Delivery status per bakery. Error details stay internal: they can describe the bakery's systems.
        webhooks: order.deliveries.map((delivery) => ({
            bakery: delivery.bakery,
            event: EVENT_NAMES[delivery.event],
            status: delivery.status,
            attempts: delivery.attempts,
            nextAttemptAt: delivery.status === 'pending' ? delivery.nextAttemptAt.toISOString() : null,
            deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
            lastResponseStatus: delivery.lastResponseStatus,
        })),
        createdAt: order.createdAt.toISOString(),
        cancelledAt: order.cancelledAt?.toISOString() ?? null,
    };
}

export type OrderDetails = ReturnType<typeof toOrder>;

const cutoffTime = () => `${String(env.ORDER_CUTOFF_HOUR).padStart(2, '0')}:00`;

const formatCap = (cap: Prisma.Decimal | null) => (cap ? formatMoney(cap) : null);

/** What an agent needs to know before ordering. */
export function orderingRules(actor: CompanyActor, now = new Date()) {
    const today = dateInZone(env.APP_TIMEZONE, now);
    const todayOpen = now < zonedTimeToUtc(today, env.ORDER_CUTOFF_HOUR, env.APP_TIMEZONE);
    return {
        timezone: env.APP_TIMEZONE,
        today,
        cutoffTime: cutoffTime(),
        cutoffRule: `Orders and cancellations for a delivery date close at ${cutoffTime()} on that date (${env.APP_TIMEZONE}).`,
        earliestDeliveryDate: todayOpen ? today : addDays(today, 1),
        latestDeliveryDate: addDays(today, MAX_DAYS_AHEAD),
        maxOrderTotal: formatCap(agentSpendingCap(actor)),
    };
}

function requestHash(deliveryDate: string, quantities: Map<string, number>): string {
    const items = [...quantities].sort(([a], [b]) => a.localeCompare(b));
    return createHash('sha256').update(JSON.stringify({ deliveryDate, items })).digest('hex');
}

async function findReplay(companyId: string, idempotencyKey: string, hash: string): Promise<OrderDetails | null> {
    const existing = await prisma.order.findUnique({
        where: { companyId_idempotencyKey: { companyId, idempotencyKey } },
        select: { requestHash: true, ...orderSelect },
    });
    if (!existing) return null;
    if (existing.requestHash !== hash) {
        throw unprocessable('idempotency_key_reused', 'This Idempotency-Key was already used for a different order.');
    }
    return toOrder(existing);
}

const isUniqueViolation = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export async function placeOrder(
    actor: CompanyActor,
    input: PlaceOrderInput,
    { idempotencyKey, via }: { idempotencyKey?: string; via: PlacedVia },
): Promise<{ order: OrderDetails; replayed: boolean }> {
    assertVerifiedEmail(actor);
    const now = new Date();
    const today = dateInZone(env.APP_TIMEZONE, now);
    if (input.deliveryDate > addDays(today, MAX_DAYS_AHEAD)) {
        throw unprocessable('delivery_date_too_far', `Orders can be placed up to ${MAX_DAYS_AHEAD} days ahead.`);
    }
    const cutoffAt = zonedTimeToUtc(input.deliveryDate, env.ORDER_CUTOFF_HOUR, env.APP_TIMEZONE);
    if (now >= cutoffAt) {
        throw unprocessable(
            'cutoff_passed',
            `Orders for ${input.deliveryDate} closed at ${cutoffTime()} (${env.APP_TIMEZONE}).`,
        );
    }

    // The same product twice in one request becomes a single line
    const quantities = new Map<string, number>();
    for (const item of input.items)
        quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    const hash = requestHash(input.deliveryDate, quantities);

    if (idempotencyKey) {
        const replay = await findReplay(actor.companyId, idempotencyKey, hash);
        if (replay) return { order: replay, replayed: true };
    }

    const products = await prisma.product.findMany({
        where: { id: { in: [...quantities.keys()] }, ...available },
        select: { id: true, name: true, unit: true, price: true, bakeryId: true },
    });
    const missing = [...quantities.keys()].filter((id) => !products.some((product) => product.id === id));
    if (missing.length > 0) {
        throw unprocessable('products_unavailable', 'Some products do not exist or are no longer available.', {
            productIds: missing,
        });
    }

    const linesByBakery = new Map<string, OrderLine[]>();
    let total = toMoney(0);
    for (const product of products) {
        const quantity = quantities.get(product.id) ?? 0;
        const subtotal = product.price.mul(quantity);
        total = total.add(subtotal);
        const line: OrderLine = {
            productId: product.id,
            name: product.name,
            unit: product.unit,
            quantity,
            unitPrice: product.price,
            subtotal,
        };
        linesByBakery.set(product.bakeryId, [...(linesByBakery.get(product.bakeryId) ?? []), line]);
    }

    const cap = agentSpendingCap(actor);
    if (cap && total.gt(cap)) {
        throw unprocessable(
            'spending_limit_exceeded',
            `This agent can place orders of up to ${formatMoney(cap)}. This order totals ${formatMoney(total)}.`,
        );
    }

    const company = await prisma.company.findUniqueOrThrow({
        where: { id: actor.companyId },
        select: { id: true, name: true },
    });
    const orderId = randomUUID();

    try {
        // One write: the order, its items and the outbox rows commit together or not at all
        await prisma.order.create({
            data: {
                id: orderId,
                companyId: actor.companyId,
                deliveryDate: toDateColumn(input.deliveryDate),
                cutoffAt,
                placedVia: via,
                placedByUserId: actor.kind === 'api-key' ? null : actor.userId,
                apiKeyId: actor.kind === 'api-key' ? actor.apiKeyId : null,
                oauthGrantId: actor.kind === 'oauth' ? actor.grantId : null,
                idempotencyKey: idempotencyKey ?? null,
                requestHash: hash,
                total,
                items: {
                    create: [...linesByBakery].flatMap(([bakeryId, lines]) =>
                        lines.map((line) => ({
                            productId: line.productId,
                            bakeryId,
                            productName: line.name,
                            unit: line.unit,
                            quantity: line.quantity,
                            unitPrice: line.unitPrice,
                        })),
                    ),
                },
                fulfillments: {
                    create: [...linesByBakery].map(([bakeryId, lines]) => ({
                        bakeryId,
                        subtotal: lines.reduce((sum, line) => sum.add(line.subtotal), toMoney(0)),
                    })),
                },
                deliveries: {
                    create: [...linesByBakery].map(([bakeryId, lines]) => {
                        const deliveryId = randomUUID();
                        const payload = orderPlacedPayload({
                            deliveryId,
                            orderId,
                            deliveryDate: input.deliveryDate,
                            company,
                            placedVia: via,
                            lines,
                            createdAt: now,
                        });
                        return { id: deliveryId, bakeryId, event: 'order_placed', payload };
                    }),
                },
            },
        });
    } catch (error) {
        // Two requests with the same Idempotency-Key raced: return the one that won
        if (idempotencyKey && isUniqueViolation(error)) {
            const replay = await findReplay(actor.companyId, idempotencyKey, hash);
            if (replay) return { order: replay, replayed: true };
        }
        throw error;
    }

    return { order: await getOrder(actor, orderId), replayed: false };
}

export async function getOrder(actor: CompanyActor, id: string): Promise<OrderDetails> {
    const order = await prisma.order.findFirst({ where: { id, companyId: actor.companyId }, select: orderSelect });
    if (!order) throw notFound('Order');
    return toOrder(order);
}

export async function listOrders(
    actor: CompanyActor,
    { status, from, to, ...pagination }: z.infer<typeof listOrdersSchema>,
) {
    const where: Prisma.OrderWhereInput = {
        companyId: actor.companyId,
        ...(status && { status }),
        ...((from || to) && {
            deliveryDate: { ...(from && { gte: toDateColumn(from) }), ...(to && { lte: toDateColumn(to) }) },
        }),
    };
    const [orders, total] = await prisma.$transaction([
        prisma.order.findMany({
            where,
            orderBy: [{ deliveryDate: 'desc' }, { createdAt: 'desc' }],
            skip: (pagination.page - 1) * pagination.pageSize,
            take: pagination.pageSize,
            select: {
                id: true,
                status: true,
                deliveryDate: true,
                placedVia: true,
                total: true,
                createdAt: true,
                _count: { select: { items: true } },
            },
        }),
        prisma.order.count({ where }),
    ]);
    const data = orders.map((order) => ({
        id: order.id,
        status: order.status,
        deliveryDate: fromDateColumn(order.deliveryDate),
        placedVia: order.placedVia,
        total: formatMoney(order.total),
        itemCount: order._count.items,
        createdAt: order.createdAt.toISOString(),
    }));
    return { data, meta: pageMeta(pagination, total) };
}

export async function getTodaysOrders(actor: CompanyActor): Promise<OrderDetails[]> {
    const orders = await prisma.order.findMany({
        where: { companyId: actor.companyId, deliveryDate: toDateColumn(dateInZone(env.APP_TIMEZONE)) },
        select: orderSelect,
        orderBy: { createdAt: 'asc' },
    });
    return orders.map(toOrder);
}

/**
 * Bakeries that already received the order get an "order.cancelled" webhook.
 * Webhooks that were never delivered are simply dropped.
 */
export async function cancelOrder(actor: CompanyActor, id: string): Promise<OrderDetails> {
    const now = new Date();
    await prisma.$transaction(async (tx) => {
        // Lock the order so a concurrent cancellation waits for this one
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id}::uuid AND company_id = ${actor.companyId}::uuid FOR UPDATE`;
        const order = await tx.order.findFirst({
            where: { id, companyId: actor.companyId },
            select: {
                status: true,
                cutoffAt: true,
                deliveryDate: true,
                company: { select: { id: true, name: true } },
                deliveries: { where: { event: 'order_placed' }, select: { id: true, bakeryId: true } },
            },
        });
        if (!order) throw notFound('Order');
        if (order.status === 'cancelled') return;
        if (now >= order.cutoffAt) {
            throw unprocessable('cutoff_passed', 'The cancellation deadline for this order has passed.');
        }

        await tx.order.update({ where: { id }, data: { status: 'cancelled', cancelledAt: now } });
        for (const delivery of order.deliveries) {
            const dropped = await tx.webhookDelivery.updateMany({
                where: { id: delivery.id, status: { in: ['pending', 'failed'] } },
                data: { status: 'cancelled', lockedAt: null },
            });
            if (dropped.count > 0) continue;

            // Already delivered, or being delivered right now: tell the bakery
            const deliveryId = randomUUID();
            await tx.webhookDelivery.create({
                data: {
                    id: deliveryId,
                    orderId: id,
                    bakeryId: delivery.bakeryId,
                    event: 'order_cancelled',
                    payload: orderCancelledPayload({
                        deliveryId,
                        orderId: id,
                        deliveryDate: fromDateColumn(order.deliveryDate),
                        company: order.company,
                        cancelledAt: now,
                    }),
                },
            });
        }
    });
    return getOrder(actor, id);
}

export const rejectOrderSchema = z.object({ reason: z.string().trim().min(3).max(500) });

/**
 * A bakery accepts or rejects its part of an order. Rejecting is only possible until the cutoff,
 * while the company can still order the items elsewhere; accepting is possible any time before
 * delivery. The answer is final. A rejection e-mails whoever placed the order (or the company).
 */
export async function respondToOrder(
    bakeryId: string,
    orderId: string,
    answer: { status: 'accepted' } | { status: 'rejected'; reason: string },
) {
    const now = new Date();
    await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
        const fulfillment = await tx.orderFulfillment.findUnique({
            where: { orderId_bakeryId: { orderId, bakeryId } },
            select: {
                status: true,
                bakery: { select: { name: true } },
                order: {
                    select: {
                        status: true,
                        cutoffAt: true,
                        deliveryDate: true,
                        company: { select: { email: true } },
                        placedByUser: { select: { email: true } },
                    },
                },
            },
        });
        if (!fulfillment) throw notFound('Order');
        const { order } = fulfillment;

        if (fulfillment.status === answer.status) return; // Same answer twice: nothing to do
        if (fulfillment.status !== 'awaiting') {
            throw conflict('already_answered', `You already ${fulfillment.status} this order.`);
        }
        if (order.status === 'cancelled') throw conflict('order_cancelled', 'The company cancelled this order.');
        if (answer.status === 'rejected' && now >= order.cutoffAt) {
            throw unprocessable('cutoff_passed', 'Orders can only be rejected until the cutoff.');
        }

        await tx.orderFulfillment.update({
            where: { orderId_bakeryId: { orderId, bakeryId } },
            data: {
                status: answer.status,
                respondedAt: now,
                rejectionReason: answer.status === 'rejected' ? answer.reason : null,
            },
        });
        if (answer.status === 'rejected') {
            await queueEmail(
                tx,
                emails.orderRejected(order.placedByUser?.email ?? order.company.email, {
                    bakeryName: fulfillment.bakery.name,
                    orderId,
                    deliveryDate: fromDateColumn(order.deliveryDate),
                    reason: answer.reason,
                }),
            );
        }
    });
}
