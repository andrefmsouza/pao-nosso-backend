import type { DeliveryStatus, OrderStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';

/**
 * Order status follows its "order.placed" deliveries: confirmed when every bakery received it,
 * failed when none did, partial when only some did. Nothing changes while deliveries are in flight.
 */
export function statusFromDeliveries(statuses: DeliveryStatus[]): OrderStatus | null {
    const relevant = statuses.filter((status) => status !== 'cancelled');
    if (relevant.length === 0) return null;
    if (relevant.some((status) => status === 'pending' || status === 'processing')) return null;
    if (relevant.every((status) => status === 'delivered')) return 'confirmed';
    if (relevant.every((status) => status === 'failed')) return 'failed';
    return 'partial';
}

export async function refreshOrderStatus(orderId: string): Promise<void> {
    const deliveries = await prisma.webhookDelivery.findMany({
        where: { orderId, event: 'order_placed' },
        select: { status: true },
    });
    const status = statusFromDeliveries(deliveries.map((delivery) => delivery.status));
    if (!status) return;

    // Never overwrite a cancellation that happened in the meantime
    await prisma.order.updateMany({ where: { id: orderId, status: { not: 'cancelled' } }, data: { status } });
}
