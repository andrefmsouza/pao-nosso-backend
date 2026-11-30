import { PrismaClient, type DeliveryStatus, type OrderStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { env } from '../src/config/env.js';
import { apiKeyPrefix, hashApiKey } from '../src/lib/api-keys.js';
import { withCheckDigits } from '../src/lib/cnpj.js';
import { toMoney } from '../src/lib/money.js';
import { hashPassword } from '../src/lib/password.js';
import { searchKey } from '../src/lib/search.js';
import { addDays, dateInZone, toDateColumn, zonedTimeToUtc } from '../src/lib/time.js';
import { orderPlacedPayload, type OrderLine } from '../src/modules/webhooks/events.js';
import { DEMO_ADMIN, DEMO_BAKERIES, DEMO_BAKERY_PORT, DEMO_COMPANIES, DEMO_PASSWORD } from './demo-data.js';

const prisma = new PrismaClient();

/** Small seeded PRNG (mulberry32), so every run creates the same order history. */
function seededRandom(seed: number) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

async function main() {
    if (env.NODE_ENV === 'production') throw new Error('Refusing to seed a production database.');

    await prisma.$executeRaw`TRUNCATE oauth_tokens, oauth_authorizations, oauth_grants, oauth_clients, email_messages, refresh_tokens, user_tokens, platform_admins, order_fulfillments, rate_limit_counters, webhook_deliveries, order_items, orders, company_api_keys, company_users, companies, products, bakeries CASCADE`;

    const bakeries = [];
    for (const demo of DEMO_BAKERIES) {
        const bakery = await prisma.bakery.create({
            data: {
                name: demo.name,
                cnpj: withCheckDigits(demo.cnpjBase),
                email: demo.email,
                searchName: searchKey(demo.name),
                status: 'approved',
                reviewedAt: new Date(),
                apiKeyHash: hashApiKey(demo.apiKey),
                webhookSecret: demo.webhookSecret,
                webhookUrl: `http://localhost:${DEMO_BAKERY_PORT}/bakeries/${demo.slug}/webhooks`,
                products: {
                    create: demo.products.map(([name, description, price, unit]) => ({
                        name,
                        searchName: searchKey(name),
                        description,
                        price,
                        unit,
                    })),
                },
            },
            include: { products: true },
        });
        bakeries.push(bakery);
    }
    const productCount = bakeries.reduce((sum, bakery) => sum + bakery.products.length, 0);
    console.log(`Created ${bakeries.length} bakeries and ${productCount} products`);

    const companies = [];
    for (const demo of DEMO_COMPANIES) {
        const users = [];
        for (const user of demo.users) {
            users.push({ ...user, passwordHash: await hashPassword(DEMO_PASSWORD), emailVerifiedAt: new Date() });
        }
        const company = await prisma.company.create({
            data: {
                name: demo.name,
                cnpj: withCheckDigits(demo.cnpjBase),
                email: demo.email,
                users: { create: users },
                apiKeys: {
                    create: {
                        label: demo.apiKey.label,
                        keyPrefix: apiKeyPrefix(demo.apiKey.key),
                        keyHash: hashApiKey(demo.apiKey.key),
                        maxOrderTotal: demo.apiKey.maxOrderTotal,
                    },
                },
            },
            include: { users: true, apiKeys: true },
        });
        companies.push(company);
    }
    console.log(`Created ${companies.length} companies with their users and API keys`);

    // Order history for the last four weeks, so listings and filters have something to show
    const random = seededRandom(42);
    const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)] as T;
    const today = dateInZone(env.APP_TIMEZONE);
    let orderCount = 0;

    for (const company of companies) {
        for (let daysAgo = 28; daysAgo >= 1; daysAgo--) {
            const deliveryDate = addDays(today, -daysAgo);
            const weekday = new Date(`${deliveryDate}T12:00:00Z`).getUTCDay();
            if (weekday === 0 || weekday === 6 || random() < 0.25) continue;

            const linesByBakery = new Map<string, OrderLine[]>();
            for (const bakery of new Set([pick(bakeries), pick(bakeries)])) {
                const products = new Set([pick(bakery.products), pick(bakery.products)]);
                linesByBakery.set(
                    bakery.id,
                    [...products].map((product) => {
                        const quantity = 5 + Math.floor(random() * 26);
                        return {
                            productId: product.id,
                            name: product.name,
                            unit: product.unit,
                            quantity,
                            unitPrice: product.price,
                            subtotal: product.price.mul(quantity),
                        };
                    }),
                );
            }

            const bakeryIds = [...linesByBakery.keys()];
            const roll = random();
            let status: OrderStatus =
                roll < 0.8 ? 'confirmed' : roll < 0.9 ? 'partial' : roll < 0.95 ? 'failed' : 'cancelled';
            if (status === 'partial' && bakeryIds.length === 1) status = 'confirmed';
            const deliveryStatus = (index: number): DeliveryStatus => {
                if (status === 'confirmed') return 'delivered';
                if (status === 'failed') return 'failed';
                if (status === 'cancelled') return 'cancelled';
                return index === 0 ? 'delivered' : 'failed';
            };

            const orderId = randomUUID();
            const createdAt = zonedTimeToUtc(addDays(deliveryDate, -1), 15, env.APP_TIMEZONE);
            const placedVia = random() < 0.5 ? 'mcp' : 'api';
            const total = [...linesByBakery.values()].flat().reduce((sum, line) => sum.add(line.subtotal), toMoney(0));

            await prisma.order.create({
                data: {
                    id: orderId,
                    companyId: company.id,
                    status,
                    deliveryDate: toDateColumn(deliveryDate),
                    cutoffAt: zonedTimeToUtc(deliveryDate, env.ORDER_CUTOFF_HOUR, env.APP_TIMEZONE),
                    placedVia,
                    placedByUserId: placedVia === 'api' ? (company.users[0]?.id ?? null) : null,
                    apiKeyId: placedVia === 'mcp' ? (company.apiKeys[0]?.id ?? null) : null,
                    total,
                    createdAt,
                    cancelledAt: status === 'cancelled' ? createdAt : null,
                    items: {
                        create: [...linesByBakery].flatMap(([bakeryId, lines]) =>
                            lines.map((line) => ({
                                productId: line.productId,
                                bakeryId,
                                productName: line.name,
                                unit: line.unit,
                                quantity: line.quantity,
                                unitPrice: line.unitPrice,
                            })),
                        ),
                    },
                    fulfillments: {
                        create: [...linesByBakery].map(([bakeryId, lines]) => ({
                            bakeryId,
                            subtotal: lines.reduce((sum, line) => sum.add(line.subtotal), toMoney(0)),
                            status: 'accepted' as const,
                            respondedAt: createdAt,
                        })),
                    },
                    deliveries: {
                        create: [...linesByBakery].map(([bakeryId, lines], index) => {
                            const deliveryId = randomUUID();
                            const result = deliveryStatus(index);
                            const attempted = result !== 'cancelled';
                            return {
                                id: deliveryId,
                                bakeryId,
                                event: 'order_placed' as const,
                                status: result,
                                attempts: !attempted ? 0 : result === 'delivered' ? 1 : env.WEBHOOK_MAX_ATTEMPTS,
                                lastResponseStatus: !attempted ? null : result === 'delivered' ? 200 : 503,
                                lastAttemptAt: attempted ? createdAt : null,
                                deliveredAt: result === 'delivered' ? createdAt : null,
                                payload: orderPlacedPayload({
                                    deliveryId,
                                    orderId,
                                    deliveryDate,
                                    company: { id: company.id, name: company.name },
                                    placedVia,
                                    lines,
                                    createdAt,
                                }),
                                createdAt,
                            };
                        }),
                    },
                },
            });
            orderCount++;
        }
    }
    console.log(`Created ${orderCount} past orders`);

    await prisma.platformAdmin.create({
        data: { ...DEMO_ADMIN, passwordHash: await hashPassword(DEMO_PASSWORD) },
    });
    console.log(`Created platform admin ${DEMO_ADMIN.email}`);
    console.log(`\nDemo users log in with the password "${DEMO_PASSWORD}". API keys are listed in the README.`);
}

main()
    .catch((error: unknown) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
