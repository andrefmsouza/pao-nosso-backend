import { setTimeout as sleep } from 'node:timers/promises';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { deleteExpiredRateLimitCounters } from './middleware/rate-limit.js';
import { runDeliveryCycle } from './modules/webhooks/dispatcher.js';

const CLEANUP_EVERY_MS = 10 * 60_000;

// Delivers webhooks from the outbox table. Run as many copies as needed:
// rows are claimed with FOR UPDATE SKIP LOCKED, so no delivery is processed twice at once.
let stopping = false;
let lastCleanup = 0;

async function cleanUp() {
    if (Date.now() - lastCleanup < CLEANUP_EVERY_MS) return;
    lastCleanup = Date.now();
    const deleted = await deleteExpiredRateLimitCounters();
    if (deleted > 0) logger.debug({ deleted }, 'Deleted expired rate limit counters');
}

async function main() {
    logger.info({ pollIntervalMs: env.WORKER_POLL_INTERVAL_MS }, 'Webhook worker started');
    while (!stopping) {
        try {
            await cleanUp();
            const processed = await runDeliveryCycle();
            if (processed === 0) await sleep(env.WORKER_POLL_INTERVAL_MS);
        } catch (error) {
            logger.error({ err: error }, 'Delivery cycle failed');
            await sleep(env.WORKER_POLL_INTERVAL_MS);
        }
    }
    await prisma.$disconnect();
    logger.info('Webhook worker stopped');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        stopping = true;
    });
}

void main();
