import { defineConfig } from 'vitest/config';

const TEST_DATABASE_URL =
    process.env.TEST_DATABASE_URL ?? 'postgresql://pao_nosso:pao_nosso@localhost:5432/pao_nosso_test';

export default defineConfig({
    test: {
        // Integration test files share one database, so files run one at a time
        fileParallelism: false,
        env: {
            NODE_ENV: 'test',
            LOG_LEVEL: 'silent',
            DATABASE_URL: TEST_DATABASE_URL,
            JWT_SECRET: 'test-jwt-secret-with-at-least-32-characters',
            API_KEY_PEPPER: 'test-pepper-with-at-least-32-characters',
            APP_TIMEZONE: 'America/Sao_Paulo',
            ORDER_CUTOFF_HOUR: '9',
            RATE_LIMIT_ENABLED: 'false',
            WEBHOOK_ALLOW_PRIVATE_URLS: 'true',
            WEBHOOK_MAX_ATTEMPTS: '3',
            WEBHOOK_TIMEOUT_MS: '2000',
            ALERT_WEBHOOK_URL: '',
            CORS_ORIGINS: '',
        },
        projects: [
            { extends: true, test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
            {
                extends: true,
                test: {
                    name: 'integration',
                    include: ['test/integration/**/*.test.ts'],
                    globalSetup: ['test/integration/global-setup.ts'],
                    setupFiles: ['test/integration/setup.ts'],
                    testTimeout: 20_000,
                    hookTimeout: 60_000,
                },
            },
        ],
    },
});
