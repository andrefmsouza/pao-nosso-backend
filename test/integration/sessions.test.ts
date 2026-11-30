import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { runEmailCycle, setMailTransport } from '../../src/modules/emails/email-dispatcher.js';
import {
    api,
    createBakery,
    createCompany,
    createProduct,
    PASSWORD,
    tokenFromLatestEmail,
    tomorrow,
} from './helpers.js';

const NEW_PASSWORD = 'a-brand-new-password';

describe('refresh tokens', () => {
    it('rotate on every use', async () => {
        const company = await createCompany();

        const first = await api().post('/v1/auth/refresh').send({ refreshToken: company.refreshToken }).expect(200);
        expect(first.body.data.refreshToken).not.toBe(company.refreshToken);
        await api().get('/v1/me').set('authorization', `Bearer ${first.body.data.accessToken}`).expect(200);

        const second = await api()
            .post('/v1/auth/refresh')
            .send({ refreshToken: first.body.data.refreshToken })
            .expect(200);
        expect(second.body.data.expiresIn).toBeGreaterThan(0);
    });

    it('end the whole login when a rotated token is reused', async () => {
        const company = await createCompany();
        const rotated = await api().post('/v1/auth/refresh').send({ refreshToken: company.refreshToken }).expect(200);

        // An attacker replays the old token: it fails, and so does the legitimate new one
        await api().post('/v1/auth/refresh').send({ refreshToken: company.refreshToken }).expect(401);
        await api().post('/v1/auth/refresh').send({ refreshToken: rotated.body.data.refreshToken }).expect(401);
    });

    it('stop working after logout', async () => {
        const company = await createCompany();
        await api().post('/v1/auth/logout').set('authorization', company.auth).expect(204);
        await api().post('/v1/auth/refresh').send({ refreshToken: company.refreshToken }).expect(401);
    });

    it('are stored as hashes only', async () => {
        const company = await createCompany();
        const stored = await prisma.refreshToken.findMany();
        expect(JSON.stringify(stored)).not.toContain(company.refreshToken);
    });
});

describe('e-mail verification', () => {
    it('is required before ordering and done with the e-mailed link', async () => {
        const company = await createCompany('Acme', { verified: false });
        const bakery = await createBakery();
        const product = await createProduct(bakery.apiKey, { name: 'Pão de Queijo', price: '2.50' });
        const order = { deliveryDate: tomorrow(), items: [{ productId: product.id, quantity: 1 }] };

        const blocked = await api().post('/v1/orders').set('authorization', company.auth).send(order).expect(403);
        expect(blocked.body.code).toBe('email_not_verified');

        const token = await tokenFromLatestEmail(company.email);
        await api().post('/v1/auth/verify-email').send({ token }).expect(204);
        await api().post('/v1/auth/verify-email').send({ token }).expect(400); // single use

        await api().post('/v1/orders').set('authorization', company.auth).send(order).expect(201);
        const me = await api().get('/v1/me').set('authorization', company.auth).expect(200);
        expect(me.body.data.emailVerified).toBe(true);
    });

    it('sends e-mails through the outbox and clears their content once sent', async () => {
        const company = await createCompany('Acme', { verified: false });
        const sent: string[] = [];
        setMailTransport({ send: async (message) => void sent.push(message.to) });

        expect(await runEmailCycle()).toBe(1);
        expect(sent).toEqual([company.email]);
        const email = await prisma.emailMessage.findFirstOrThrow();
        expect(email).toMatchObject({ status: 'sent', text: null });
    });

    it('retries e-mails that fail to send', async () => {
        await createCompany('Acme', { verified: false });
        setMailTransport({
            send: async () => {
                throw new Error('SMTP is down');
            },
        });
        await runEmailCycle();
        const email = await prisma.emailMessage.findFirstOrThrow();
        expect(email).toMatchObject({ status: 'pending', attempts: 1, lastError: 'SMTP is down' });
        expect(email.text).not.toBeNull();
    });
});

describe('password reset', () => {
    it('answers the same for unknown e-mails', async () => {
        const response = await api()
            .post('/v1/auth/forgot-password')
            .send({ email: 'nobody@nowhere.example' })
            .expect(202);
        expect(response.body.data.message).toContain('If the e-mail belongs to an account');
        expect(await prisma.emailMessage.count()).toBe(0);
    });

    it('sets a new password and ends every session', async () => {
        const company = await createCompany();
        await api().post('/v1/auth/forgot-password').send({ email: company.email }).expect(202);
        const token = await tokenFromLatestEmail(company.email);

        await api().post('/v1/auth/reset-password').send({ token, password: NEW_PASSWORD }).expect(204);

        await api().get('/v1/me').set('authorization', company.auth).expect(401);
        await api().post('/v1/auth/refresh').send({ refreshToken: company.refreshToken }).expect(401);
        await api().post('/v1/auth/login').send({ email: company.email, password: PASSWORD }).expect(401);
        await api().post('/v1/auth/login').send({ email: company.email, password: NEW_PASSWORD }).expect(200);
        await api().post('/v1/auth/reset-password').send({ token, password: 'yet-another-password' }).expect(400);
    });
});

describe('invitations', () => {
    it('let the invited person choose a password and join verified', async () => {
        const company = await createCompany();
        const invited = await api()
            .post('/v1/users')
            .set('authorization', company.auth)
            .send({ name: 'Maria', email: 'maria@acme.example' })
            .expect(201);
        expect(invited.body.data.status).toBe('invited');

        // No password yet: logging in fails like a wrong password
        await api().post('/v1/auth/login').send({ email: 'maria@acme.example', password: 'anything-long' }).expect(401);

        const token = await tokenFromLatestEmail('maria@acme.example');
        const session = await api()
            .post('/v1/auth/accept-invitation')
            .send({ token, password: NEW_PASSWORD })
            .expect(200);
        const me = await api()
            .get('/v1/me')
            .set('authorization', `Bearer ${session.body.data.accessToken}`)
            .expect(200);
        expect(me.body.data).toMatchObject({ role: 'member', emailVerified: true, company: { id: company.companyId } });
    });

    it('can be sent again, which invalidates the previous link', async () => {
        const company = await createCompany();
        const invited = await api()
            .post('/v1/users')
            .set('authorization', company.auth)
            .send({ name: 'Maria', email: 'maria@acme.example' })
            .expect(201);
        const first = await tokenFromLatestEmail('maria@acme.example');

        await api().post(`/v1/users/${invited.body.data.id}/invitation`).set('authorization', company.auth).expect(202);

        await api().post('/v1/auth/accept-invitation').send({ token: first, password: NEW_PASSWORD }).expect(400);
        const second = await tokenFromLatestEmail('maria@acme.example');
        await api().post('/v1/auth/accept-invitation').send({ token: second, password: NEW_PASSWORD }).expect(200);
    });
});
