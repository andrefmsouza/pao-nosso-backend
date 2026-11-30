import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/lib/prisma.js';
import { api, createApiKey, createCompany, PASSWORD, tokenFromLatestEmail } from './helpers.js';

const NEW_PASSWORD = 'another-long-password';

async function addMember(adminAuth: string, email: string, role: 'admin' | 'member' = 'member') {
    const response = await api()
        .post('/v1/users')
        .set('authorization', adminAuth)
        .send({ name: 'Team Member', email, role })
        .expect(201);
    const session = await api()
        .post('/v1/auth/accept-invitation')
        .send({ token: await tokenFromLatestEmail(email), password: NEW_PASSWORD })
        .expect(200);
    return { id: response.body.data.id as string, auth: `Bearer ${session.body.data.accessToken as string}` };
}

describe('sessions', () => {
    it('logout revokes every token of the user', async () => {
        const company = await createCompany();
        const second = await api().post('/v1/auth/login').send({ email: company.email, password: PASSWORD });

        await api().post('/v1/auth/logout').set('authorization', company.auth).expect(204);

        await api().get('/v1/me').set('authorization', company.auth).expect(401);
        await api().get('/v1/me').set('authorization', `Bearer ${second.body.data.accessToken}`).expect(401);
    });

    it('changing the password needs the current one and signs out other sessions', async () => {
        const company = await createCompany();

        const wrong = await api()
            .post('/v1/me/password')
            .set('authorization', company.auth)
            .send({ currentPassword: 'not-my-password', newPassword: NEW_PASSWORD })
            .expect(400);
        expect(wrong.body.code).toBe('wrong_password');

        const changed = await api()
            .post('/v1/me/password')
            .set('authorization', company.auth)
            .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
            .expect(200);

        await api().get('/v1/me').set('authorization', company.auth).expect(401);
        await api().get('/v1/me').set('authorization', `Bearer ${changed.body.data.accessToken}`).expect(200);
        await api().post('/v1/auth/login').send({ email: company.email, password: PASSWORD }).expect(401);
        await api().post('/v1/auth/login').send({ email: company.email, password: NEW_PASSWORD }).expect(200);
    });

    it('answers 401 with WWW-Authenticate, a request id and no caching', async () => {
        const response = await api().get('/v1/me').set('x-request-id', 'req-123').expect(401);
        expect(response.headers['www-authenticate']).toContain('Bearer');
        expect(response.headers['x-request-id']).toBe('req-123');
        expect(response.headers['cache-control']).toBe('no-store');
    });
});

describe('API keys', () => {
    it('require the password and expire', async () => {
        const company = await createCompany();

        const denied = await api()
            .post('/v1/api-keys')
            .set('authorization', company.auth)
            .send({ label: 'Agent', password: 'wrong-password' })
            .expect(400);
        expect(denied.body.code).toBe('wrong_password');

        const key = await createApiKey(company.token, { label: 'Agent', expiresInDays: 30 });
        const days = (new Date(key.expiresAt ?? 0).getTime() - Date.now()) / 86_400_000;
        expect(days).toBeGreaterThan(29);
        expect(days).toBeLessThanOrEqual(30);
    });

    it('stop working once expired', async () => {
        const company = await createCompany();
        const key = await createApiKey(company.token);
        await api().get('/v1/orders').set('x-api-key', key.key).expect(200);

        await prisma.companyApiKey.update({ where: { id: key.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

        await api().get('/v1/orders').set('x-api-key', key.key).expect(401);
        const list = await api().get('/v1/api-keys').set('authorization', company.auth).expect(200);
        expect(list.body.data).toEqual([]);
    });

    it('cannot reach account, team or key management', async () => {
        const company = await createCompany();
        const key = await createApiKey(company.token);
        await api().get('/v1/me').set('authorization', `Bearer ${key.key}`).expect(401);
        await api().get('/v1/users').set('x-api-key', key.key).expect(401);
        await api().get('/v1/api-keys').set('x-api-key', key.key).expect(401);
    });

    it('are limited to 10 active keys per company', async () => {
        const company = await createCompany();
        await prisma.companyApiKey.createMany({
            data: Array.from({ length: 10 }, (_, i) => ({
                companyId: company.companyId,
                label: `Key ${i}`,
                keyPrefix: `cpk_${i}`,
                keyHash: `hash-${company.companyId}-${i}`,
            })),
        });
        const response = await api()
            .post('/v1/api-keys')
            .set('authorization', company.auth)
            .send({ label: 'One too many', password: PASSWORD })
            .expect(409);
        expect(response.body.code).toBe('too_many_api_keys');
    });
});

describe('team', () => {
    it('lets admins add members, who cannot manage the team', async () => {
        const company = await createCompany();
        const member = await addMember(company.auth, 'member@team.example');

        const list = await api().get('/v1/users').set('authorization', company.auth).expect(200);
        expect(list.body.data).toHaveLength(2);
        expect(list.body.data[0]).not.toHaveProperty('passwordHash');

        await api().get('/v1/users').set('authorization', member.auth).expect(403);
    });

    it('scopes users to the company', async () => {
        const acme = await createCompany('Acme');
        const other = await createCompany('Other');
        const member = await addMember(other.auth, 'member@other.example');

        await api().patch(`/v1/users/${member.id}`).set('authorization', acme.auth).send({ active: false }).expect(404);
    });

    it('applies role changes and deactivation right away', async () => {
        const company = await createCompany();
        const member = await addMember(company.auth, 'promoted@team.example');

        await api()
            .patch(`/v1/users/${member.id}`)
            .set('authorization', company.auth)
            .send({ role: 'admin' })
            .expect(200);
        await api().get('/v1/users').set('authorization', member.auth).expect(200);

        await api()
            .patch(`/v1/users/${member.id}`)
            .set('authorization', company.auth)
            .send({ active: false })
            .expect(200);
        await api().get('/v1/me').set('authorization', member.auth).expect(401);
    });

    it('keeps at least one active admin', async () => {
        const company = await createCompany();
        const me = await api().get('/v1/me').set('authorization', company.auth).expect(200);

        const response = await api()
            .patch(`/v1/users/${me.body.data.id}`)
            .set('authorization', company.auth)
            .send({ role: 'member' })
            .expect(422);
        expect(response.body.code).toBe('last_admin');
    });
});

describe('rate limits', () => {
    afterEach(() => {
        env.RATE_LIMIT_ENABLED = false;
    });

    it('blocks an address that keeps sending invalid API keys', async () => {
        env.RATE_LIMIT_ENABLED = true;
        for (let i = 0; i < 20; i++) {
            await api().get('/v1/orders').set('x-api-key', `cpk_guess_${i}`).expect(401);
        }
        const blocked = await api().get('/v1/orders').set('x-api-key', 'cpk_guess_last').expect(429);
        expect(blocked.body.code).toBe('rate_limited');
        expect(await prisma.rateLimitCounter.count()).toBeGreaterThan(0);
    });
});
