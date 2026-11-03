import type { WebhookEvent } from '@prisma/client';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { refreshOrderStatus } from '../orders/order-status.js';
import { sendAlert } from './alerts.js';
import { retryDelayMs } from './backoff.js';
import { EVENT_NAMES } from './events.js';
import { postJson, type PostResult } from './http-client.js';
import { assertPublicUrl } from './safe-url.js';
import { SIGNATURE_HEADER, signatureHeader } from './signature.js';

/**
 * Atomically claims due deliveries. FOR UPDATE SKIP LOCKED lets several workers run
 * side by side without ever picking the same row. Rows stuck in "processing" for more
 * than 5 minutes (a worker crashed mid-delivery) are picked up again.
 */
export async function claimDueDeliveries(limit: number): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
        UPDATE webhook_deliveries
        SET status = 'processing', locked_at = now(), attempts = attempts + 1, updated_at = now()
        WHERE id IN (
            SELECT id FROM webhook_deliveries
            WHERE (status = 'pending' AND next_attempt_at <= now())
               OR (status = 'processing' AND locked_at < now() - interval '5 minutes')
            ORDER BY next_attempt_at
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
        )
        RETURNING id`;
    return rows.map((row) => row.id);
}

async function send(delivery: {
    id: string;
    event: WebhookEvent;
    attempts: number;
    payload: unknown;
    bakery: { webhookUrl: string | null; webhookSecret: string };
}): Promise<PostResult> {
    if (!delivery.bakery.webhookUrl) return { ok: false, status: null, error: 'The bakery has no webhook URL.' };

    const url = new URL(delivery.bakery.webhookUrl);
    try {
        await assertPublicUrl(url, env.WEBHOOK_ALLOW_PRIVATE_URLS);
    } catch (error) {
        return { ok: false, status: null, error: (error as Error).message };
    }

    // Sign and send the exact same bytes
    const body = JSON.stringify(delivery.payload);
    return postJson(url, body, {
        timeoutMs: env.WEBHOOK_TIMEOUT_MS,
        allowPrivate: env.WEBHOOK_ALLOW_PRIVATE_URLS,
        headers: {
            'x-pao-nosso-event': EVENT_NAMES[delivery.event],
            'x-pao-nosso-delivery-id': delivery.id,
            'x-pao-nosso-attempt': String(delivery.attempts),
            [SIGNATURE_HEADER]: signatureHeader(delivery.bakery.webhookSecret, body),
        },
    });
}

export async function processDelivery(id: string): Promise<void> {
    const delivery = await prisma.webhookDelivery.findUnique({
        where: { id },
        include: { bakery: { select: { name: true, webhookUrl: true, webhookSecret: true } } },
    });
    if (!delivery || delivery.status !== 'processing') return;

    const result = await send(delivery);
    const now = new Date();
    const attemptFields = { lastAttemptAt: now, lockedAt: null, lastResponseStatus: result.status };
    const log = logger.child({ deliveryId: id, orderId: delivery.orderId, bakeryId: delivery.bakeryId });

    if (result.ok) {
        await prisma.webhookDelivery.updateMany({
            where: { id, status: 'processing' },
            data: { ...attemptFields, status: 'delivered', deliveredAt: now, lastError: null },
        });
        log.info({ attempt: delivery.attempts }, 'Webhook delivered');
    } else if (delivery.attempts >= env.WEBHOOK_MAX_ATTEMPTS || !delivery.bakery.webhookUrl) {
        await prisma.webhookDelivery.updateMany({
            where: { id, status: 'processing' },
            data: { ...attemptFields, status: 'failed', lastError: result.error ?? null },
        });
        await sendAlert(
            `Webhook to ${delivery.bakery.name} failed after ${delivery.attempts} attempt(s): ${result.error}`,
            {
                deliveryId: id,
                orderId: delivery.orderId,
            },
        );
    } else {
        const delay = retryDelayMs(delivery.attempts);
        await prisma.webhookDelivery.updateMany({
            where: { id, status: 'processing' },
            data: {
                ...attemptFields,
                status: 'pending',
                nextAttemptAt: new Date(now.getTime() + delay),
                lastError: result.error ?? null,
            },
        });
        log.warn({ attempt: delivery.attempts, retryInMs: delay, error: result.error }, 'Webhook failed, will retry');
    }

    if (delivery.event === 'order_placed') await refreshOrderStatus(delivery.orderId);
}

/** Claims and delivers one batch. Returns how many deliveries were processed. */
export async function runDeliveryCycle(batchSize = 10): Promise<number> {
    const ids = await claimDueDeliveries(batchSize);
    const results = await Promise.allSettled(ids.map((id) => processDelivery(id)));
    for (const result of results) {
        if (result.status === 'rejected')
            logger.error({ err: result.reason }, 'Unexpected error while delivering a webhook');
    }
    return ids.length;
}
