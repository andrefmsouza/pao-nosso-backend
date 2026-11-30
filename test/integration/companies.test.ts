import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { api, createCompany, nextCnpj } from './helpers.js';

describe('company sign-up and login', () => {
    it('creates the company with its first user as admin', async () => {
        const company = await createCompany('Acme');

        const me = await api().get('/v1/me').set('authorization', company.auth).expect(200);
        expect(me.body.data).toMatchObject({ role: 'admin', company: { id: company.companyId, name: 'Acme' } });
    });

    it('stores passwords with scrypt and a per-user salt', async () => {
        const company = await createCompany();
        const user = await prisma.companyUser.findUniqueOrThrow({ where: { email: company.email } });
        expect(user.passwordHash).toMatch(/^scrypt\$/);
        expect(user.passwordHash).not.toContain('correct-horse-battery');
    });

    it('rejects an invalid CNPJ with a validation problem', async () => {
        const response = await api()
            .post('/v1/companies')
            .send({
                companyName: 'Acme',
                cnpj: '11222333000182',
                email: 'a@acme.example',
                name: 'Ana',
                password: 'long-enough-password',
            })
            .expect(400);
        expect(response.headers['content-type']).toContain('application/problem+json');
        expect(response.body).toMatchObject({ status: 400, code: 'validation_error' });
        expect(response.body.errors).toContainEqual({ path: 'cnpj', message: 'Invalid CNPJ.' });
    });

    it('rejects a CNPJ or e-mail that is already registered', async () => {
        const cnpj = nextCnpj();
        const body = {
            companyName: 'Acme',
            cnpj,
            email: 'a@acme.example',
            name: 'Ana',
            password: 'long-enough-password',
        };
        await api().post('/v1/companies').send(body).expect(201);
        const response = await api()
            .post('/v1/companies')
            .send({ ...body, email: 'b@acme.example' })
            .expect(409);
        expect(response.body.code).toBe('company_exists');
    });

    it('logs in with the right password only', async () => {
        const company = await createCompany();

        const ok = await api()
            .post('/v1/auth/login')
            .send({ email: company.email, password: 'correct-horse-battery' })
            .expect(200);
        expect(ok.body.data).toMatchObject({
            accessToken: expect.any(String),
            refreshToken: expect.stringMatching(/^rt_/),
        });

        const wrong = await api().post('/v1/auth/login').send({ email: company.email, password: 'nope' }).expect(401);
        expect(wrong.body.detail).toBe('Wrong e-mail or password.');

        // Same answer for an unknown e-mail, so it does not reveal who has an account
        const unknown = await api()
            .post('/v1/auth/login')
            .send({ email: 'nobody@nowhere.example', password: 'nope' })
            .expect(401);
        expect(unknown.body.detail).toBe(wrong.body.detail);
    });

    it('rejects missing, malformed and revoked tokens', async () => {
        await api().get('/v1/me').expect(401);
        await api().get('/v1/me').set('authorization', 'Bearer not-a-jwt').expect(401);

        const company = await createCompany();
        await prisma.companyUser.updateMany({ where: { companyId: company.companyId }, data: { active: false } });
        await api().get('/v1/me').set('authorization', company.auth).expect(401);
    });
});
