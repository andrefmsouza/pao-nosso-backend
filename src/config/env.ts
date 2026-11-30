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
    /** Access tokens are short-lived; clients renew them with a refresh token */
    JWT_EXPIRES_IN: z.string().default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    /** A login ends after this many days, however often it is refreshed */
    SESSION_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(90),
    API_KEY_PEPPER: z.string().min(32, 'must be at least 32 characters'),

    /** Where this API is reachable. Used as the OAuth issuer and in the MCP resource metadata. */
    PUBLIC_URL: z.url().default('http://localhost:3000'),
    /** The web app that opens the links sent by e-mail (verify e-mail, invitations, password reset) */
    APP_URL: z.url().default('http://localhost:5173'),
    /** Unverified users can log in but cannot order, invite people or connect agents */
    REQUIRE_VERIFIED_EMAIL: booleanString.default(true),

    /** "log" prints e-mails to the worker log (development); "smtp" sends them through SMTP_URL */
    MAIL_TRANSPORT: z.enum(['log', 'smtp']).default('log'),
    SMTP_URL: z.url().optional(),
    MAIL_FROM: z.string().default('Pão Nosso <no-reply@paonosso.example>'),
    MAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),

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
    if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_URL) {
        console.error('Invalid environment configuration: MAIL_TRANSPORT=smtp needs SMTP_URL.');
        process.exit(1);
    }
    if (env.NODE_ENV === 'production' && env.MAIL_TRANSPORT === 'log') {
        console.warn('MAIL_TRANSPORT=log in production: e-mails, including password reset links, go to the logs.');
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
