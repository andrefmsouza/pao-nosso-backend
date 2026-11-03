import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

/** Logs the alert and, when ALERT_WEBHOOK_URL is set, posts it to Slack or Discord. */
export async function sendAlert(message: string, context: Record<string, unknown> = {}): Promise<void> {
    logger.error({ ...context, alert: true }, message);
    if (!env.ALERT_WEBHOOK_URL) return;

    try {
        await fetch(env.ALERT_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            // Slack reads `text`, Discord reads `content`
            body: JSON.stringify({ text: message, content: message }),
            signal: AbortSignal.timeout(5_000),
        });
    } catch (error) {
        logger.warn({ err: error }, 'Could not send alert');
    }
}
