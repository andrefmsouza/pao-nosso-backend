import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { addDays } from '../../src/lib/time.js';
import {
    api,
    createApiKey,
    createBakery,
    createCompany,
    createProduct,
    today,
    tomorrow,
    yesterday,
} from './helpers.js';

async function setup() {
    const company = await createCompany();
    const paoDeMel = await createBakery('Pão de Mel');
    const forno = await createBakery('Forno');
    const products = {
        paoFrances: await createProduct(paoDeMel.apiKey, { name: 'Pão Francês', price: '0.80' }),
        bala: await createProduct(paoDeMel.apiKey, { name: 'Bala', price: '0.10' }),
        paoDeQueijo: await createProduct(forno.apiKey, { name: 'Pão de Queijo', price: '2.50' }),
    };
    return { company, paoDeMel, forno, products };
}

describe('placing orders', () => {
    it('splits the order per bakery and computes exact totals', async () => {
        const { company, products } = await setup();

        const response = await api()
            .post('/v1/orders')
            .set('authorization', company.auth)
            .send({
                deliveryDate: tomorrow(),
                items: [
                    { productId: products.paoFrances.id, quantity: 3 },
                    { productId: products.bala.id, quantity: 3 },
                    { productId: products.paoDeQueijo.id, quantity: 7 },
                ],
            })
            .expect(201);

        const order = response.body.data;
        expect(response.headers.location).toBe(`/v1/orders/${order.id}`);
        expect(order).toMatchObject({ status: 'pending', deliveryDate: tomorrow(), placedVia: 'api', total: '20.20' });
        expect(order.webhooks).toHaveLength(2);
        expect(order.webhooks.every((webhook: { status: string }) => webhook.status === 'pending')).toBe(true);

        const deliveries = await prisma.webhookDelivery.findMany({ where: { orderId: order.id } });
        expect(deliveries.map((delivery) => delivery.event)).toEqual(['order_placed', 'order_placed']);
    });

    it('merges repeated products into one line', async () => {
        const { company, products } = await setup();
        const response = await api()
            .post('/v1/orders')
            .set('authorization', company.auth)
            .send({
                deliveryDate: tomorrow(),
                items: [
                    { productId: products.paoFrances.id, quantity: 2 },
                    { productId: products.paoFrances.id, quantity: 3 },
                ],
            })
            .expect(201);
        expect(response.body.data.items).toEqual([expect.objectContaining({ quantity: 5, subtotal: '4.00' })]);
    });

    it('replays the same order for a repeated Idempotency-Key', async () => {
        const { company, products } = await setup();
        const body = { deliveryDate: tomorrow(), items: [{ productId: products.paoFrances.id, quantity: 10 }] };
        const send = (payload: object) =>
            api()
                .post('/v1/orders')
                .set('authorization', company.auth)
                .set('idempotency-key', 'breakfast-1')
                .send(payload);

        const first = await send(body).expect(201);
        const retry = await send(body).expect(200);
        expect(retry.headers['idempotent-replayed']).toBe('true');
        expect(retry.body.data.id).toBe(first.body.data.id);
        expect(await prisma.order.count()).toBe(1);

        const different = await send({ ...body, items: [{ productId: products.paoFrances.id, quantity: 11 }] }).expect(
            422,
        );
        expect(different.body.code).toBe('idempotency_key_reused');
    });

    it('enforces the cutoff and the booking window', async () => {
        const { company, products } = await setup();
        const order = (deliveryDate: string) =>
            api()
                .post('/v1/orders')
                .set('authorization', company.auth)
                .send({ deliveryDate, items: [{ productId: products.paoFrances.id, quantity: 1 }] });

        expect((await order(yesterday()).expect(422)).body.code).toBe('cutoff_passed');
        expect((await order(addDays(today(), 31)).expect(422)).body.code).toBe('delivery_date_too_far');
        await order(addDays(today(), 30)).expect(201);
    });

    it('rejects products that are not available', async () => {
        const { company, paoDeMel, products } = await setup();
        await api()
            .delete(`/v1/bakeries/me/products/${products.bala.id}`)
            .set('x-api-key', paoDeMel.apiKey)
            .expect(204);

        const response = await api()
            .post('/v1/orders')
            .set('authorization', company.auth)
            .send({ deliveryDate: tomorrow(), items: [{ productId: products.bala.id, quantity: 1 }] })
            .expect(422);
        expect(response.body).toMatchObject({
            code: 'products_unavailable',
            errors: { productIds: [products.bala.id] },
        });
    });

    it('applies the spending cap of the API key', async () => {
        const { company, products } = await setup();
        const key = await createApiKey(company.token, { label: 'Agent', maxOrderTotal: '10.00' });
        const order = (quantity: number) =>
            api()
                .post('/v1/orders')
                .set('x-api-key', key.key)
                .send({ deliveryDate: tomorrow(), items: [{ productId: products.paoDeQueijo.id, quantity }] });

        expect((await order(5).expect(422)).body.code).toBe('spending_limit_exceeded');
        const placed = await order(4).expect(201);
        expect(placed.body.data.total).toBe('10.00');
    });
});

describe('reading orders', () => {
    it('lists orders with pagination and returns the ordering rules', async () => {
        const { company, products } = await setup();
        for (const days of [1, 2, 3]) {
            await api()
                .post('/v1/orders')
                .set('authorization', company.auth)
                .send({
                    deliveryDate: addDays(today(), days),
                    items: [{ productId: products.paoFrances.id, quantity: 1 }],
                })
                .expect(201);
        }

        const page = await api()
            .get('/v1/orders')
            .query({ pageSize: 2 })
            .set('authorization', company.auth)
            .expect(200);
        expect(page.body.meta).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
        expect(page.body.data[0].deliveryDate).toBe(addDays(today(), 3));

        const rules = await api().get('/v1/orders/rules').set('authorization', company.auth).expect(200);
        expect(rules.body.data).toMatchObject({ timezone: 'America/Sao_Paulo', today: today(), cutoffTime: '09:00' });

        const todays = await api().get('/v1/orders/today').set('authorization', company.auth).expect(200);
        expect(todays.body.data).toEqual([]);
    });
});

describe('cancelling orders', () => {
    it('drops webhooks that were not delivered yet', async () => {
        const { company, products } = await setup();
        const placed = await api()
            .post('/v1/orders')
            .set('authorization', company.auth)
            .send({ deliveryDate: tomorrow(), items: [{ productId: products.paoFrances.id, quantity: 1 }] })
            .expect(201);

        const cancelled = await api()
            .post(`/v1/orders/${placed.body.data.id}/cancel`)
            .set('authorization', company.auth)
            .expect(200);
        expect(cancelled.body.data.status).toBe('cancelled');
        expect(cancelled.body.data.webhooks).toEqual([
            expect.objectContaining({ event: 'order.placed', status: 'cancelled' }),
        ]);

        // Cancelling twice is harmless
        await api().post(`/v1/orders/${placed.body.data.id}/cancel`).set('authorization', company.auth).expect(200);
    });

    it('refuses to cancel after the cutoff', async () => {
        const { company, products } = await setup();
        const placed = await api()
            .post('/v1/orders')
            .set('authorization', company.auth)
            .send({ deliveryDate: tomorrow(), items: [{ productId: products.paoFrances.id, quantity: 1 }] })
            .expect(201);
        await prisma.order.update({
            where: { id: placed.body.data.id },
            data: { cutoffAt: new Date(Date.now() - 1000) },
        });

        const response = await api()
            .post(`/v1/orders/${placed.body.data.id}/cancel`)
            .set('authorization', company.auth)
            .expect(422);
        expect(response.body.code).toBe('cutoff_passed');
    });
});
