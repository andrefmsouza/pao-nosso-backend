/**
 * Testes de integração — Produtos
 *
 * Cobre:
 *   GET /v1/products
 *   GET /v1/products/compare?name=...
 *   GET /v1/products/:id
 */
import request from 'supertest';
import { createApp } from './helpers/app';
import { makeProduct, ID } from './helpers/factories';

jest.mock('../config/prisma', () => ({
    prisma: {
        product: {
            findFirst: jest.fn(),
            findMany:  jest.fn(),
            count:     jest.fn(),
            create:    jest.fn(),
            update:    jest.fn(),
        },
        bakery: { findFirst: jest.fn() },
        $transaction: jest.fn(),
    },
}));

import { prisma } from '../config/prisma';
const db = prisma as any;

let app: any;
beforeAll(() => { app = createApp(); });

// ─── GET /v1/products ─────────────────────────────────────────────────────────

describe('GET /v1/products', () => {
    const url = '/v1/products';

    it('deve retornar 200 com lista de produtos', async () => {
        db.$transaction.mockResolvedValue([[makeProduct()], 1]);

        const res = await request(app).get(url);

        expect(res.status).toBe(200);
        expect(res.body.status).toBe(true);
        expect(Array.isArray(res.body.data)).toBe(true);
        expect(res.body.total).toBe(1);
    });

    it('deve aceitar filtro por bakeryId', async () => {
        db.$transaction.mockResolvedValue([[makeProduct()], 1]);

        const res = await request(app).get(`${url}?bakeryId=${ID.bakery}`);

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(1);
    });

    it('deve retornar lista vazia quando não há produtos', async () => {
        db.$transaction.mockResolvedValue([[], 0]);

        const res = await request(app).get(url);

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(0);
    });
});

// ─── GET /v1/products/compare ─────────────────────────────────────────────────

describe('GET /v1/products/compare', () => {
    const url = '/v1/products/compare';

    it('deve retornar 200 com produtos ordenados por preço', async () => {
        db.product.findMany.mockResolvedValue([
            makeProduct({ id: ID.product,  price: '3.50', bakery: { id: ID.bakery,  name: 'Padaria A' } }),
            makeProduct({ id: ID.product2, price: '3.80', bakery: { id: ID.bakery2, name: 'Padaria B' } }),
        ]);

        const res = await request(app).get(`${url}?name=pão+de+queijo`);

        expect(res.status).toBe(200);
        expect(res.body.status).toBe(true);
        expect(res.body.data).toHaveLength(2);
        // Primeiro resultado deve ter menor preço
        expect(Number(res.body.data[0].price)).toBeLessThanOrEqual(Number(res.body.data[1].price));
    });

    it('deve retornar 400 quando name não é enviado', async () => {
        const res = await request(app).get(url);
        expect(res.status).toBe(400);
    });
});

// ─── GET /v1/products/:id ─────────────────────────────────────────────────────

describe('GET /v1/products/:id', () => {
    it('deve retornar 200 com dados do produto', async () => {
        db.product.findFirst.mockResolvedValue(makeProduct());

        const res = await request(app).get(`/v1/products/${ID.product}`);

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveProperty('id', ID.product);
        expect(res.body.data).toHaveProperty('price');
    });

    it('deve retornar 404 para produto inexistente', async () => {
        db.product.findFirst.mockResolvedValue(null);

        const res = await request(app).get(`/v1/products/${ID.product}`);

        expect(res.status).toBe(404);
    });
});
