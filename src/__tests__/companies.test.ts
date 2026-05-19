/**
 * Testes de integração — Empresas
 *
 * Cobre:
 *   POST /v1/companies/register
 *   POST /v1/companies/login
 *   GET  /v1/companies/me
 */
import request from 'supertest';
import { createApp } from './helpers/app';
import { makeCompany, makeCompanyUser, makeCompanyRegisterPayload, ID } from './helpers/factories';
import { userToken, expiredToken } from './helpers/auth.helper';

jest.mock('../config/prisma', () => ({
    prisma: {
        company:     { findFirst: jest.fn(), create: jest.fn() },
        companyUser: { findFirst: jest.fn(), create: jest.fn() },
        companyApiKey: { findFirst: jest.fn(), update: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('../queues/sqs', () => ({
    SQSQueue: { sendMessages: jest.fn().mockResolvedValue({ status: 'success' }) },
}));

jest.mock('../config/nodemailer', () => ({
    default: { sendMail: jest.fn().mockResolvedValue(true) },
}));

import { prisma } from '../config/prisma';
const db = prisma as any;

let app: any;
beforeAll(() => { app = createApp(); });

// ─── POST /v1/companies/register ─────────────────────────────────────────────

describe('POST /v1/companies/register', () => {
    const url = '/v1/companies/register';

    it('deve retornar 201 com token ao cadastrar empresa válida', async () => {
        db.$transaction.mockResolvedValue({
            companyId: ID.company, userId: ID.user, email: 'admin@novaempresa.com', name: 'Admin Nova',
        });

        const res = await request(app).post(url).send(makeCompanyRegisterPayload());

        expect(res.status).toBe(201);
        expect(res.body.status).toBe(true);
        expect(res.body.data).toHaveProperty('token');
    });

    it('deve retornar 400 quando senhas não coincidem', async () => {
        const res = await request(app)
            .post(url)
            .send(makeCompanyRegisterPayload({ confirmPassword: 'SenhaDiferente' }));
        expect(res.status).toBe(400);
    });

    it('deve retornar 400 quando e-mail é inválido', async () => {
        const res = await request(app)
            .post(url)
            .send(makeCompanyRegisterPayload({ email: 'nao-e-email' }));
        expect(res.status).toBe(400);
    });

    it('deve retornar 400 quando CNPJ tem tamanho incorreto', async () => {
        const res = await request(app)
            .post(url)
            .send(makeCompanyRegisterPayload({ cnpj: '123' }));
        expect(res.status).toBe(400);
    });
});

// ─── POST /v1/companies/login ─────────────────────────────────────────────────

describe('POST /v1/companies/login', () => {
    const url = '/v1/companies/login';

    it('deve retornar 200 com token JWT em login válido', async () => {
        db.companyUser.findFirst.mockResolvedValue(makeCompanyUser());

        const res = await request(app).post(url).send({
            email: 'joao@acme.com', password: 'Senha@123',
        });

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveProperty('token');
    });

    it('deve retornar 400 com credenciais inválidas', async () => {
        db.companyUser.findFirst.mockResolvedValue(null);

        const res = await request(app).post(url).send({
            email: 'joao@acme.com', password: 'SenhaErrada',
        });

        expect(res.status).toBe(400);
        expect(res.body.status).toBe(false);
    });

    it('deve retornar 400 quando e-mail não é enviado', async () => {
        const res = await request(app).post(url).send({ password: 'Senha@123' });
        expect(res.status).toBe(400);
    });
});

// ─── GET /v1/companies/me ─────────────────────────────────────────────────────

describe('GET /v1/companies/me', () => {
    const url = '/v1/companies/me';

    it('deve retornar 403 sem token', async () => {
        const res = await request(app).get(url);
        expect(res.status).toBe(403);
    });

    it('deve retornar 403 com token expirado', async () => {
        const res = await request(app).get(url).set('Authorization', `Bearer ${expiredToken()}`);
        expect(res.status).toBe(403);
    });

    it('deve retornar 200 com dados do usuário autenticado', async () => {
        db.companyUser.findFirst.mockResolvedValue(makeCompanyUser());

        const res = await request(app).get(url).set('Authorization', `Bearer ${userToken()}`);

        expect(res.status).toBe(200);
        expect(res.body.data).toHaveProperty('email');
        expect(res.body.data).toHaveProperty('company');
    });

    it('deve retornar 400 quando usuário do token não existe no banco', async () => {
        db.companyUser.findFirst.mockResolvedValue(null);

        const res = await request(app).get(url).set('Authorization', `Bearer ${userToken()}`);

        expect(res.status).toBe(400);
    });
});
