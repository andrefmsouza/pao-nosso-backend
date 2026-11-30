import { setTimeout as sleep } from 'node:timers/promises';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { deleteExpiredRateLimitCounters } from './middleware/rate-limit.js';
import { runEmailCycle } from './modules/emails/email-dispatcher.js';
import { runDeliveryCycle } from './modules/webhooks/dispatcher.js';

const CLEANUP_EVERY_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

// Sends webhooks and e-mails from their outbox tables. Run as many copies as needed:
// rows are claimed with FOR UPDATE SKIP LOCKED, so nothing is processed twice at once.
let stopping = false;
let lastCleanup = 0;

/** Expired credentials and counters have no use left. A week of margin keeps them for investigations. */
async function cleanUp() {
    if (Date.now() - lastCleanup < CLEANUP_EVERY_MS) return;
    lastCleanup = Date.now();
    const weekAgo = new Date(Date.now() - 7 * DAY_MS);
    const [counters, userTokens, refreshTokens, authorizations, oauthTokens] = await Promise.all([
        deleteExpiredRateLimitCounters(),
        prisma.userToken.deleteMany({ where: { expiresAt: { lt: weekAgo } } }),
        prisma.refreshToken.deleteMany({ where: { familyExpiresAt: { lt: weekAgo } } }),
        prisma.oAuthAuthorization.deleteMany({ where: { expiresAt: { lt: weekAgo } } }),
        prisma.oAuthToken.deleteMany({ where: { expiresAt: { lt: weekAgo } } }),
    ]);
    logger.debug(
        {
            counters,
            userTokens: userTokens.count,
            refreshTokens: refreshTokens.count,
            authorizations: authorizations.count,
            oauthTokens: oauthTokens.count,
        },
        'Cleaned up expired rows',
    );
}

async function main() {
    logger.info({ pollIntervalMs: env.WORKER_POLL_INTERVAL_MS }, 'Worker started');
    while (!stopping) {
        try {
            await cleanUp();
            const processed = (await runDeliveryCycle()) + (await runEmailCycle());
            if (processed === 0) await sleep(env.WORKER_POLL_INTERVAL_MS);
        } catch (error) {
            logger.error({ err: error }, 'Worker cycle failed');
            await sleep(env.WORKER_POLL_INTERVAL_MS);
        }
    }
    await prisma.$disconnect();
    logger.info('Worker stopped');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        stopping = true;
    });
}

void main();
