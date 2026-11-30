import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { claimDueDeliveries, runDeliveryCycle } from '../../src/modules/webhooks/dispatcher.js';
import { verifySignature } from '../../src/modules/webhooks/signature.js';
import { api, createBakery, createCompany, createProduct, tomorrow } from './helpers.js';
import { startReceiver } from './webhook-receiver.js';

let receiver: Awaited<ReturnType<typeof startReceiver>>;

beforeEach(async () => {
    receiver = await startReceiver();
});

afterEach(async () => {
    await receiver.close();
});

async function placeOrder(webhookUrl: string | undefined = receiver.url) {
    const company = await createCompany();
    const bakery = await createBakery('Padaria', webhookUrl);
    const product = await createProduct(bakery.apiKey, { name: 'Pão de Queijo', price: '2.50' });
    const response = await api()
        .post('/v1/orders')
        .set('authorization', company.auth)
        .send({ deliveryDate: tomorrow(), items: [{ productId: product.id, quantity: 4 }] })
        .expect(201);
    return { company, bakery, orderId: response.body.data.id as string };
}

/** Makes every pending delivery due now, instead of waiting for the backoff. */
const skipBackoff = () =>
    prisma.webhookDelivery.updateMany({ where: { status: 'pending' }, data: { nextAttemptAt: new Date() } });

describe('webhook delivery', () => {
    it('delivers a signed webhook and confirms the order', async () => {
        const { bakery, orderId } = await placeOrder();

        expect(await runDeliveryCycle()).toBe(1);

        const [webhook] = receiver.received;
        expect(webhook?.headers['x-pao-nosso-event']).toBe('order.placed');
        expect(
            verifySignature(
                bakery.webhookSecret,
                webhook?.rawBody ?? '',
                webhook?.headers['x-pao-nosso-signature'] as string,
            ),
        ).toBe(true);
        expect(webhook?.body.data.order).toMatchObject({
            id: orderId,
            total: '10.00',
            items: [{ name: 'Pão de Queijo', quantity: 4 }],
        });
        expect(webhook?.body.id).toBe(webhook?.headers['x-pao-nosso-delivery-id']);

        const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { deliveries: true } });
        expect(order.status).toBe('confirmed');
        expect(order.deliveries[0]).toMatchObject({ status: 'delivered', attempts: 1, lastResponseStatus: 200 });
    });

    it('retries with backoff and gives up after the last attempt', async () => {
        receiver.respondWith(500);
        const { orderId } = await placeOrder();

        await runDeliveryCycle();
        const afterFirst = await prisma.webhookDelivery.findFirstOrThrow({ where: { orderId } });
        expect(afterFirst).toMatchObject({
            status: 'pending',
            attempts: 1,
            lastError: 'Bakery responded with HTTP 500',
        });
        expect(afterFirst.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
        // Not due yet, so nothing happens
        expect(await runDeliveryCycle()).toBe(0);

        // WEBHOOK_MAX_ATTEMPTS is 3 in the test environment
        for (let attempt = 2; attempt <= 3; attempt++) {
            await skipBackoff();
            await runDeliveryCycle();
        }
        const delivery = await prisma.webhookDelivery.findFirstOrThrow({ where: { orderId } });
        expect(delivery).toMatchObject({ status: 'failed', attempts: 3 });
        expect(receiver.received).toHaveLength(3);
        expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('failed');
    });

    it('recovers when the bakery comes back', async () => {
        receiver.respondWith(503);
        const { orderId } = await placeOrder();
        await runDeliveryCycle();

        receiver.respondWith(200);
        await skipBackoff();
        await runDeliveryCycle();
        expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('confirmed');
    });

    it('fails right away when the bakery has no webhook URL', async () => {
        const { orderId } = await placeOrder(undefined);
        await prisma.bakery.updateMany({ data: { webhookUrl: null } });

        await runDeliveryCycle();
        const delivery = await prisma.webhookDelivery.findFirstOrThrow({ where: { orderId } });
        expect(delivery).toMatchObject({ status: 'failed', attempts: 1 });
    });

    it('notifies bakeries that already received a cancelled order', async () => {
        const { company, orderId } = await placeOrder();
        await runDeliveryCycle();

        await api().post(`/v1/orders/${orderId}/cancel`).set('authorization', company.auth).expect(200);
        await runDeliveryCycle();

        expect(receiver.received.map((webhook) => webhook.body.type)).toEqual(['order.placed', 'order.cancelled']);
        expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('cancelled');
    });

    it('never hands the same delivery to two workers', async () => {
        await placeOrder();
        await placeOrder();

        const [first, second] = await Promise.all([claimDueDeliveries(10), claimDueDeliveries(10)]);
        const claimed = [...(first ?? []), ...(second ?? [])];
        expect(claimed).toHaveLength(2);
        expect(new Set(claimed).size).toBe(2);
    });

    it('picks up deliveries left behind by a crashed worker', async () => {
        const { orderId } = await placeOrder();
        await prisma.webhookDelivery.updateMany({
            where: { orderId },
            data: { status: 'processing', lockedAt: new Date(Date.now() - 10 * 60_000) },
        });

        expect(await runDeliveryCycle()).toBe(1);
        expect(receiver.received).toHaveLength(1);
    });
});

describe('webhook deliveries for bakeries', () => {
    it('lists deliveries with their errors and retries a failed one', async () => {
        const { bakery, orderId } = await placeOrder();
        receiver.respondWith(500);
        for (let attempt = 0; attempt < 3; attempt++) {
            await skipBackoff();
            await runDeliveryCycle();
        }

        const list = await api()
            .get('/v1/bakeries/me/webhook-deliveries?status=failed')
            .set('x-api-key', bakery.apiKey)
            .expect(200);
        expect(list.body.data).toHaveLength(1);
        const failed = list.body.data[0] as { id: string; lastError: string };
        expect(failed.lastError).toContain('500');
        expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('failed');

        receiver.respondWith(200);
        const retried = await api()
            .post(`/v1/bakeries/me/webhook-deliveries/${failed.id}/retry`)
            .set('x-api-key', bakery.apiKey)
            .expect(200);
        expect(retried.body.data).toMatchObject({ status: 'pending', attempts: 0 });

        await runDeliveryCycle();
        expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('confirmed');

        // Delivered now, so there is nothing left to retry
        await api()
            .post(`/v1/bakeries/me/webhook-deliveries/${failed.id}/retry`)
            .set('x-api-key', bakery.apiKey)
            .expect(409);
    });

    it("does not let a bakery touch another bakery's deliveries", async () => {
        await placeOrder();
        const delivery = await prisma.webhookDelivery.findFirstOrThrow();
        const other = await createBakery('Outra');
        await api()
            .post(`/v1/bakeries/me/webhook-deliveries/${delivery.id}/retry`)
            .set('x-api-key', other.apiKey)
            .expect(404);
    });
});
