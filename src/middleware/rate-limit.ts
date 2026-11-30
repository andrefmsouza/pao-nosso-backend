import type { Request, RequestHandler } from 'express';
import { rateLimit, type IncrementResponse, type Options, type Store } from 'express-rate-limit';
import { createHmac } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

/**
 * Fixed-window counters in PostgreSQL. Unlike the default in-memory store, limits hold across
 * several API instances and survive restarts. One upsert per request is cheap at this scale.
 */
export class PostgresRateLimitStore implements Store {
    private windowMs = 60_000;
    readonly localKeys = false;

    constructor(readonly prefix: string) {}

    init(options: Options): void {
        this.windowMs = options.windowMs;
    }

    async increment(key: string): Promise<IncrementResponse> {
        const resetAt = new Date(Date.now() + this.windowMs);
        const [row] = await prisma.$queryRaw<Array<{ hits: number; reset_at: Date }>>`
            INSERT INTO rate_limit_counters (key, hits, reset_at) VALUES (${this.prefix + key}, 1, ${resetAt})
            ON CONFLICT (key) DO UPDATE SET
                hits = CASE WHEN rate_limit_counters.reset_at <= now() THEN 1 ELSE rate_limit_counters.hits + 1 END,
                reset_at = CASE WHEN rate_limit_counters.reset_at <= now() THEN EXCLUDED.reset_at
                                ELSE rate_limit_counters.reset_at END
            RETURNING hits, reset_at`;
        return { totalHits: Number(row?.hits ?? 1), resetTime: row?.reset_at ?? resetAt };
    }

    async decrement(key: string): Promise<void> {
        await prisma.$executeRaw`UPDATE rate_limit_counters SET hits = GREATEST(hits - 1, 0) WHERE key = ${this.prefix + key}`;
    }

    async resetKey(key: string): Promise<void> {
        await prisma.rateLimitCounter.deleteMany({ where: { key: this.prefix + key } });
    }
}

/** Expired counters are useless; the worker calls this from time to time. */
export async function deleteExpiredRateLimitCounters(): Promise<number> {
    const { count } = await prisma.rateLimitCounter.deleteMany({ where: { resetAt: { lt: new Date() } } });
    return count;
}

interface LimiterOptions {
    name: string;
    limit: number;
    windowMs: number;
    message: string;
    keyGenerator?: (req: Request) => string;
    skip?: (req: Request) => boolean;
    /** Count only failed requests (for example, invalid credentials) */
    onlyFailures?: (statusCode: number) => boolean;
}

function limiter(options: LimiterOptions): RequestHandler {
    return rateLimit({
        windowMs: options.windowMs,
        limit: options.limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        store: new PostgresRateLimitStore(`${options.name}:`),
        // If the counter table is unavailable, let the request through instead of taking the API down
        passOnStoreError: true,
        ...(options.keyGenerator && { keyGenerator: options.keyGenerator }),
        ...(options.onlyFailures && {
            skipSuccessfulRequests: true,
            requestWasSuccessful: (_req, res) => !options.onlyFailures?.(res.statusCode),
        }),
        skip: (req) => !env.RATE_LIMIT_ENABLED || Boolean(options.skip?.(req)),
        handler: (_req, _res, next) => next(new AppError(429, 'rate_limited', options.message)),
    });
}

/** For login, sign-up and password checks: slows down credential stuffing and mass sign-ups. */
export const authRateLimit = limiter({
    name: 'auth',
    limit: 20,
    windowMs: 15 * 60_000,
    message: 'Too many attempts. Try again in a few minutes.',
});

/** The company or bakery API key in the request, if any (X-API-Key or a bearer token). */
function apiKeyOf(req: Request): string | undefined {
    const header = req.get('x-api-key');
    if (header) return header;
    const [scheme, value] = (req.get('authorization') ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !value) return undefined;
    return value.startsWith('cpk_') || value.startsWith('bak_') ? value : undefined;
}

const hasApiKey = (req: Request) => apiKeyOf(req) !== undefined;

/**
 * General limits for /v1 and /mcp:
 * - requests with an API key count per key, whatever the IP, so one integration cannot eat
 *   another's quota behind the same NAT, and changing IPs does not reset the counter;
 * - other requests count per IP;
 * - invalid keys (401) count per IP, so guessing keys is not a way around the limit.
 */
export function apiRateLimits(): RequestHandler[] {
    return [
        limiter({
            name: 'ip',
            limit: env.RATE_LIMIT_PER_MINUTE,
            windowMs: 60_000,
            skip: hasApiKey,
            message: 'Too many requests from this address. Try again in a minute.',
        }),
        limiter({
            name: 'key',
            limit: env.API_KEY_RATE_LIMIT_PER_MINUTE,
            windowMs: 60_000,
            skip: (req) => !hasApiKey(req),
            // Never store the raw key, not even in the counter table
            keyGenerator: (req) =>
                createHmac('sha256', env.API_KEY_PEPPER)
                    .update(apiKeyOf(req) ?? '')
                    .digest('hex'),
            message: 'This API key reached its request limit. Try again in a minute.',
        }),
        limiter({
            name: 'bad-key',
            limit: 20,
            windowMs: 15 * 60_000,
            skip: (req) => !hasApiKey(req),
            onlyFailures: (status) => status === 401,
            message: 'Too many invalid API keys from this address. Try again in a few minutes.',
        }),
    ];
}
