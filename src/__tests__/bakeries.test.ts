/**
 * Testes de integração — Padarias
 *
 * Cobre:
 *   POST /v1/bakeries/register
 *   GET  /v1/bakeries
 *   GET  /v1/bakeries/:id
 */
import request from 'supertest';
import { createApp } from './helpers/app';
import { makeBakery, makeBakeryRegisterPayload, ID } from './helpers/factories';

jest.mock('../config/prisma', () => ({
    prisma: {
        bakery: {
            findFirst: jest.fn(),
            findMany:  jest.fn(),
            count:     jest.fn(),
            create:    jest.fn(),
            update:    jest.fn(),
        },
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

// ─── POST /v1/bakeries/register ───────────────────────────────────────────────

describe('POST /v1/bakeries/register', () => {
    const url = '/v1/bakeries/register';

    it('deve retornar 201 com api_key ao cadastrar padaria válida', async () => {
        db.bakery.findFirst.mockResolvedValue(null);
        db.bakery.create.mockResolvedValue({
            id: ID.bakery, name: 'Nova Padaria', email: 'nova@padaria.com', apiKey: 'bak_abc123',
        });

        const res = await request(app).post(url).send(makeBakeryRegisterPayload());

        expect(res.status).toBe(201);
        expect(res.body.status).toBe(true);
        expect(res.body.data).toHaveProperty('apiKey');
    });

    it('deve retornar 400 quando e-mail já está cadastrado', async () => {
        db.bakery.findFirst.mockResolvedValue(makeBakery());

        const res = await request(app).post(url).send(makeBakeryRegisterPayload());

        expect(res.status).toBe(400);
        expect(res.body.status).toBe(false);
    });

    it('deve retornar 400 quando CNPJ tem tamanho inválido', async () => {
        const res = await request(app).post(url).send(makeBakeryRegisterPayload({ cnpj: '123' }));
        expect(res.status).toBe(400);
    });

    it('deve retornar 400 quando e-mail é inválido', async () => {
        const res = await request(app).post(url).send(makeBakeryRegisterPayload({ email: 'nao-e-email' }));
        expect(res.status).toBe(400);
    });
});

// ─── GET /v1/bakeries ─────────────────────────────────────────────────────────

describe('GET /v1/bakeries', () => {
    const url = '/v1/bakeries';

    it('deve retornar 200 com lista de padarias', async () => {
        db.$transaction.mockResolvedValue([[makeBakery()], 1]);

        const res = await request(app).get(url);

        expect(res.status).toBe(200);
        expect(res.body.status).toBe(true);
        expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('deve retornar 200 com lista vazia quando não há padarias', async () => {
        db.$transaction.mockResolvedValue([[], 0]);

        const res = await request(app).get(url);

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(0);
        expect(res.body.total).toBe(0);
    });
});

// ─── GET /v1/bakeries/:id ─────────────────────────────────────────────────────

describe('GET /v1/bakeries/:id', () => {
    it('deve retornar 200 com dados da padaria', async () => {
        db.bakery.findFirst.mockResolvedValue(makeBakery());

        const res = await request(app).get(`/v1/bakeries/${ID.bakery}`);

        expect(res.status).toBe(200);
        expect(res.body.status).toBe(true);
        expect(res.body.data).toHaveProperty('id', ID.bakery);
    });

    it('deve retornar 404 para padaria inexistente', async () => {
        db.bakery.findFirst.mockResolvedValue(null);

        const res = await request(app).get(`/v1/bakeries/${ID.bakery}`);

        expect(res.status).toBe(404);
        expect(res.body.status).toBe(false);
    });
});
