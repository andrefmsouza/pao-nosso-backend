import { setTimeout as sleep } from 'node:timers/promises';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { runDeliveryCycle } from './modules/webhooks/dispatcher.js';

// Delivers webhooks from the outbox table. Run as many copies as needed:
// rows are claimed with FOR UPDATE SKIP LOCKED, so no delivery is processed twice at once.
let stopping = false;

async function main() {
    logger.info({ pollIntervalMs: env.WORKER_POLL_INTERVAL_MS }, 'Webhook worker started');
    while (!stopping) {
        try {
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
