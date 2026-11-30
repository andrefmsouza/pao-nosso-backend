import { describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password.js';
import { prisma } from '../../src/lib/prisma.js';
import { api, createBakery, createCompany, createProduct } from './helpers.js';

const ADMIN_PASSWORD = 'platform-admin-password';

async function adminAuth() {
    await prisma.platformAdmin.create({
        data: { name: 'Admin', email: 'admin@paonosso.example', passwordHash: await hashPassword(ADMIN_PASSWORD) },
    });
    const login = await api()
        .post('/v1/admin/auth/login')
        .send({ email: 'admin@paonosso.example', password: ADMIN_PASSWORD })
        .expect(200);
    return `Bearer ${login.body.data.accessToken as string}`;
}

describe('bakery approval', () => {
    it('keeps new bakeries out of the catalog until a platform admin approves them', async () => {
        const auth = await adminAuth();
        const bakery = await createBakery('Nova Padaria', undefined, { approved: false });
        await createProduct(bakery.apiKey, { name: 'Sonho', price: '6.00' });

        const profile = await api().get('/v1/bakeries/me').set('x-api-key', bakery.apiKey).expect(200);
        expect(profile.body.data.status).toBe('pending');
        expect((await api().get('/v1/products').expect(200)).body.data).toEqual([]);
        await api().get(`/v1/bakeries/${bakery.id}`).expect(404);

        // The bakery can still see its own catalog while it waits
        const own = await api().get('/v1/bakeries/me/products').set('x-api-key', bakery.apiKey).expect(200);
        expect(own.body.data).toHaveLength(1);

        const queue = await api().get('/v1/admin/bakeries?status=pending').set('authorization', auth).expect(200);
        expect(queue.body.data.map((b: { id: string }) => b.id)).toEqual([bakery.id]);

        await api().post(`/v1/admin/bakeries/${bakery.id}/approve`).set('authorization', auth).expect(200);
        expect((await api().get('/v1/products').expect(200)).body.data).toHaveLength(1);

        const email = await prisma.emailMessage.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
        expect(email.subject).toContain('is live');
    });

    it('suspends a bakery with a reason and removes it from the catalog', async () => {
        const auth = await adminAuth();
        const bakery = await createBakery();
        await createProduct(bakery.apiKey, { name: 'Sonho', price: '6.00' });

        await api().post(`/v1/admin/bakeries/${bakery.id}/suspend`).set('authorization', auth).send({}).expect(400);
        const suspended = await api()
            .post(`/v1/admin/bakeries/${bakery.id}/suspend`)
            .set('authorization', auth)
            .send({ reason: 'Health inspection pending' })
            .expect(200);
        expect(suspended.body.data).toMatchObject({ status: 'suspended', statusReason: 'Health inspection pending' });
        expect((await api().get('/v1/products').expect(200)).body.data).toEqual([]);

        // A suspended bakery cannot be "rejected": that decision is for new sign-ups
        await api()
            .post(`/v1/admin/bakeries/${bakery.id}/reject`)
            .set('authorization', auth)
            .send({ reason: 'No' })
            .expect(400);
    });

    it('keeps company tokens out of admin routes and admin tokens out of company routes', async () => {
        const auth = await adminAuth();
        const company = await createCompany();
        await api().get('/v1/admin/bakeries').set('authorization', company.auth).expect(401);
        await api().get('/v1/me').set('authorization', auth).expect(401);
    });

    it('ends admin sessions on logout', async () => {
        const auth = await adminAuth();
        await api().post('/v1/admin/auth/logout').set('authorization', auth).expect(204);
        await api().get('/v1/admin/bakeries').set('authorization', auth).expect(401);
    });
});
