import type { PlacedVia, ProductUnit, WebhookEvent } from '@prisma/client';
import { formatMoney, toMoney, type Money } from '../../lib/money.js';

export const EVENT_NAMES: Record<WebhookEvent, string> = {
    order_placed: 'order.placed',
    order_cancelled: 'order.cancelled',
};

export interface OrderLine {
    productId: string;
    name: string;
    unit: ProductUnit;
    quantity: number;
    unitPrice: Money;
    subtotal: Money;
}

interface EventContext {
    deliveryId: string;
    orderId: string;
    deliveryDate: string;
    company: { id: string; name: string };
}

/**
 * Each bakery receives only its own items. The delivery id doubles as the event id,
 * so bakeries can ignore duplicates (deliveries are at-least-once).
 */
export function orderPlacedPayload(
    context: EventContext & { placedVia: PlacedVia; lines: OrderLine[]; createdAt: Date },
) {
    const total = context.lines.reduce((sum, line) => sum.add(line.subtotal), toMoney(0));
    return {
        id: context.deliveryId,
        type: EVENT_NAMES.order_placed,
        createdAt: context.createdAt.toISOString(),
        data: {
            order: {
                id: context.orderId,
                deliveryDate: context.deliveryDate,
                placedVia: context.placedVia,
                company: context.company,
                items: context.lines.map((line) => ({
                    productId: line.productId,
                    name: line.name,
                    unit: line.unit,
                    quantity: line.quantity,
                    unitPrice: formatMoney(line.unitPrice),
                    subtotal: formatMoney(line.subtotal),
                })),
                total: formatMoney(total),
            },
        },
    };
}

export function orderCancelledPayload(context: EventContext & { cancelledAt: Date }) {
    return {
        id: context.deliveryId,
        type: EVENT_NAMES.order_cancelled,
        createdAt: context.cancelledAt.toISOString(),
        data: {
            order: {
                id: context.orderId,
                deliveryDate: context.deliveryDate,
                company: context.company,
                cancelledAt: context.cancelledAt.toISOString(),
            },
        },
    };
}
