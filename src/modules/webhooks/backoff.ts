const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;
const JITTER = 0.2;

/**
 * Delay before retrying after the given failed attempt: 30s, 1m, 2m, 4m... capped at 1h,
 * with ±20% jitter so many failing deliveries do not retry at the same instant.
 */
export function retryDelayMs(failedAttempt: number, random: () => number = Math.random): number {
    const base = Math.min(BASE_DELAY_MS * 2 ** (failedAttempt - 1), MAX_DELAY_MS);
    return Math.round(base * (1 + JITTER * (random() * 2 - 1)));
}
