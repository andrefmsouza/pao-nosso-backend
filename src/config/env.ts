import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    DATABASE_URL: z.string().min(1),

    JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
    JWT_EXPIRES_IN: z.string().default('8h'),
    API_KEY_PEPPER: z.string().min(32, 'must be at least 32 characters'),

    CORS_ORIGINS: z
        .string()
        .default('')
        .transform((value) =>
            value
                .split(',')
                .map((origin) => origin.trim())
                .filter(Boolean),
        ),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    RATE_LIMIT_ENABLED: booleanString.default(true),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
    API_KEY_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(600),

    APP_TIMEZONE: z.string().default('America/Sao_Paulo'),
    ORDER_CUTOFF_HOUR: z.coerce.number().int().min(0).max(23).default(9),

    WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
    WEBHOOK_ALLOW_PRIVATE_URLS: booleanString.default(false),
    WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
    ALERT_WEBHOOK_URL: z.url().optional(),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
    // Treat empty values in .env files as "not set", so defaults and optional fields apply
    const raw = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));
    const result = envSchema.safeParse(raw);
    if (!result.success) {
        console.error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
        process.exit(1);
    }

    const env = result.data;
    if (!isValidTimeZone(env.APP_TIMEZONE)) {
        console.error(
            `Invalid environment configuration: APP_TIMEZONE "${env.APP_TIMEZONE}" is not a valid IANA time zone.`,
        );
        process.exit(1);
    }
    if (env.NODE_ENV === 'production' && env.WEBHOOK_ALLOW_PRIVATE_URLS) {
        console.warn('WEBHOOK_ALLOW_PRIVATE_URLS is enabled in production. Webhooks can reach internal addresses.');
    }
    return env;
}

function isValidTimeZone(timeZone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone });
        return true;
    } catch {
        return false;
    }
}

export const env = loadEnv();
