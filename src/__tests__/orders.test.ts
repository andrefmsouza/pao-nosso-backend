/**
 * Testes de integração — Pedidos
 *
 * Cobre:
 *   POST   /v1/orders          (place order)
 *   GET    /v1/orders          (list)
 *   GET    /v1/orders/today
 *   GET    /v1/orders/:id
 *   DELETE /v1/orders/:id      (cancel)
 */
import request from 'supertest';
import { createApp } from './helpers/app';
import { makeOrder, makeProduct, makePlaceOrderPayload, ID } from './helpers/factories';
import { userToken } from './helpers/auth.helper';

jest.mock('../config/prisma', () => ({
    prisma: {
        product:  { findMany: jest.fn() },
        company:  { findUnique: jest.fn() },
        order:    { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn() },
        bakeryDispatch: { findMany: jest.fn() },
        companyApiKey:  { findFirst: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('../queues/sqs', () => ({
    SQSQueue: { sendMessages: jest.fn().mockResolvedValue({ status: 'success' }) },
}));

import { prisma } from '../config/prisma';
const db = prisma as any;

let app: any;
beforeAll(() => { app = createApp(); });

const AUTH = () => ({ Authorization: `Bearer ${userToken()}` });

// ─── POST /v1/orders ──────────────────────────────────────────────────────────

describe('POST /v1/orders', () => {
    const url = '/v1/orders';

    it('deve retornar 201 ao criar pedido válido antes do corte', async () => {
        const product = makeProduct({ price: '3.50' });
        db.product.findMany.mockResolvedValue([{
            ...product,
            bakery: { id: ID.bakery, name: 'Padaria Pão de Mel', webhookUrl: 'https://padaria.com/wh', webhookSecret: 'sec' },
        }]);
        db.company.findUnique.mockResolvedValue({ id: ID.company, name: 'Acme' });
        db.$transaction.mockResolvedValue(makeOrder());

        const res = await request(app)
            .post(url)
            .set(AUTH())
            .send(makePlaceOrderPayload());

        expect(res.status).toBe(201);
        expect(res.body.status).toBe(true);
        expect(res.body.data).toHaveProperty('id');
    });

    it('deve retornar 400 quando deliveryDate não é enviado', async () => {
        const res = await request(app)
            .post(url)
            .set(AUTH())
            .send({ items: [{ productId: ID.product, quantity: 1 }] });
        expect(res.status).toBe(400);
    });

    it('deve retornar 400 quando items está vazio', async () => {
        const res = await request(app)
            .post(url)
            .set(AUTH())
            .send({ deliveryDate: '2025-05-20', items: [] });
        expect(res.status).toBe(400);
    });

    it('deve retornar 403 sem autenticação', async () => {
        const res = await request(app).post(url).send(makePlaceOrderPayload());
        expect(res.status).toBe(403);
    });
});

// ─── GET /v1/orders ───────────────────────────────────────────────────────────

describe('GET /v1/orders', () => {
    const url = '/v1/orders';

    it('deve retornar 200 com lista de pedidos', async () => {
        db.$transaction.mockResolvedValue([[makeOrder()], 1]);

        const res = await request(app).get(url).set(AUTH());

        expect(res.status).toBe(200);
        expect(res.body.status).toBe(true);
        expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('deve retornar 403 sem autenticação', async () => {
        const res = await request(app).get(url);
        expect(res.status).toBe(403);
    });
});

// ─── GET /v1/orders/today ─────────────────────────────────────────────────────

describe('GET /v1/orders/today', () => {
    const url = '/v1/orders/today';

    it('deve retornar 200 com pedido quando existe', async () => {
        db.order.findFirst.mockResolvedValue(makeOrder());

        const res = await request(app).get(url).set(AUTH());

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveProperty('id');
    });

    it('deve retornar 200 com null quando não há pedido hoje', async () => {
        db.order.findFirst.mockResolvedValue(null);

        const res = await request(app).get(url).set(AUTH());

        expect(res.status).toBe(200);
        expect(res.body.data).toBeNull();
    });
});

// ─── GET /v1/orders/:id ───────────────────────────────────────────────────────

describe('GET /v1/orders/:id', () => {
    it('deve retornar 200 com detalhes do pedido', async () => {
        db.order.findFirst.mockResolvedValue(makeOrder());

        const res = await request(app).get(`/v1/orders/${ID.order}`).set(AUTH());

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveProperty('id', ID.order);
    });

    it('deve retornar 404 para pedido inexistente', async () => {
        db.order.findFirst.mockResolvedValue(null);

        const res = await request(app).get(`/v1/orders/${ID.order}`).set(AUTH());

        expect(res.status).toBe(404);
    });
});

// ─── DELETE /v1/orders/:id (cancel) ──────────────────────────────────────────

describe('DELETE /v1/orders/:id', () => {
    it('deve retornar 200 ao cancelar pedido pendente', async () => {
        db.order.findFirst.mockResolvedValue(
            makeOrder({ status: 'pending', cutoffAt: new Date(Date.now() + 3600000) })
        );
        db.order.update.mockResolvedValue({});

        const res = await request(app).delete(`/v1/orders/${ID.order}`).set(AUTH());

        expect(res.status).toBe(200);
        expect(res.body.status).toBe(true);
    });

    it('deve retornar 400 ao cancelar pedido já confirmado', async () => {
        db.order.findFirst.mockResolvedValue(makeOrder({ status: 'confirmed' }));

        const res = await request(app).delete(`/v1/orders/${ID.order}`).set(AUTH());

        expect(res.status).toBe(400);
    });

    it('deve retornar 404 para pedido inexistente', async () => {
        db.order.findFirst.mockResolvedValue(null);

        const res = await request(app).delete(`/v1/orders/${ID.order}`).set(AUTH());

        expect(res.status).toBe(404);
    });
});
