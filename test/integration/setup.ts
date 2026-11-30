import { afterAll, beforeEach } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';

if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) {
    throw new Error('Integration tests only run against a database whose name ends with _test.');
}

beforeEach(async () => {
    await prisma.$executeRaw`TRUNCATE oauth_tokens, oauth_authorizations, oauth_grants, oauth_clients, email_messages, refresh_tokens, user_tokens, platform_admins, order_fulfillments, rate_limit_counters, webhook_deliveries, order_items, orders, company_api_keys, company_users, companies, products, bakeries CASCADE`;
});

afterAll(async () => {
    await prisma.$disconnect();
});
