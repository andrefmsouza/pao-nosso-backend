import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { api, createBakery, createCompany, createProduct, tomorrow } from './helpers.js';

async function placeTwoBakeryOrder() {
    const company = await createCompany();
    const forno = await createBakery('Forno');
    const central = await createBakery('Central');
    const paoDeQueijo = await createProduct(forno.apiKey, { name: 'Pão de Queijo', price: '2.50' });
    const croissant = await createProduct(central.apiKey, { name: 'Croissant', price: '8.00' });
    const response = await api()
        .post('/v1/orders')
        .set('authorization', company.auth)
        .send({
            deliveryDate: tomorrow(),
            items: [
                { productId: paoDeQueijo.id, quantity: 10 },
                { productId: croissant.id, quantity: 5 },
            ],
        })
        .expect(201);
    return { company, forno, central, orderId: response.body.data.id as string };
}

describe('bakery answers', () => {
    it('shows each bakery part of the order, awaiting an answer', async () => {
        const { company, orderId } = await placeTwoBakeryOrder();
        const order = await api().get(`/v1/orders/${orderId}`).set('authorization', company.auth).expect(200);
        expect(order.body.data.bakeries).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    status: 'awaiting',
                    subtotal: '25.00',
                    bakery: expect.objectContaining({ name: 'Forno' }),
                }),
                expect.objectContaining({ status: 'awaiting', subtotal: '40.00' }),
            ]),
        );
    });

    it('lets a bakery accept and another reject, and tells the company', async () => {
        const { company, forno, central, orderId } = await placeTwoBakeryOrder();

        await api().post(`/v1/bakeries/me/orders/${orderId}/accept`).set('x-api-key', forno.apiKey).expect(204);
        await api()
            .post(`/v1/bakeries/me/orders/${orderId}/reject`)
            .set('x-api-key', central.apiKey)
            .send({ reason: 'Out of butter today' })
            .expect(204);

        const order = await api().get(`/v1/orders/${orderId}`).set('authorization', company.auth).expect(200);
        const byName = Object.fromEntries(
            order.body.data.bakeries.map((part: { bakery: { name: string } }) => [part.bakery.name, part]),
        );
        expect(byName.Forno).toMatchObject({ status: 'accepted' });
        expect(byName.Central).toMatchObject({ status: 'rejected', rejectionReason: 'Out of butter today' });

        const email = await prisma.emailMessage.findFirstOrThrow({
            where: { to: company.email },
            orderBy: { createdAt: 'desc' },
        });
        expect(email.subject).toContain('Central cannot deliver');

        const listed = await api()
            .get('/v1/bakeries/me/orders?response=rejected')
            .set('x-api-key', central.apiKey)
            .expect(200);
        expect(listed.body.data[0].response).toMatchObject({ status: 'rejected' });
    });

    it('makes the answer final and refuses answers to cancelled orders', async () => {
        const { company, forno, central, orderId } = await placeTwoBakeryOrder();
        await api().post(`/v1/bakeries/me/orders/${orderId}/accept`).set('x-api-key', forno.apiKey).expect(204);
        await api().post(`/v1/bakeries/me/orders/${orderId}/accept`).set('x-api-key', forno.apiKey).expect(204);
        const changed = await api()
            .post(`/v1/bakeries/me/orders/${orderId}/reject`)
            .set('x-api-key', forno.apiKey)
            .send({ reason: 'Changed my mind' })
            .expect(409);
        expect(changed.body.code).toBe('already_answered');

        await api().post(`/v1/orders/${orderId}/cancel`).set('authorization', company.auth).expect(200);
        const late = await api()
            .post(`/v1/bakeries/me/orders/${orderId}/accept`)
            .set('x-api-key', central.apiKey)
            .expect(409);
        expect(late.body.code).toBe('order_cancelled');
    });

    it('refuses rejections after the cutoff', async () => {
        const { forno, orderId } = await placeTwoBakeryOrder();
        await prisma.order.update({ where: { id: orderId }, data: { cutoffAt: new Date(Date.now() - 60_000) } });
        const response = await api()
            .post(`/v1/bakeries/me/orders/${orderId}/reject`)
            .set('x-api-key', forno.apiKey)
            .send({ reason: 'Too late' })
            .expect(422);
        expect(response.body.code).toBe('cutoff_passed');
    });

    it('hides orders from bakeries that are not part of them', async () => {
        const { orderId } = await placeTwoBakeryOrder();
        const stranger = await createBakery('Stranger');
        await api().post(`/v1/bakeries/me/orders/${orderId}/accept`).set('x-api-key', stranger.apiKey).expect(404);
    });
});
