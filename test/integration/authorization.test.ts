import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { hashPassword } from '../../src/lib/password.js';
import { api, createApiKey, createBakery, createCompany, createProduct, tomorrow } from './helpers.js';

// Regression tests for access-control flaws found in the first version of this API.
describe('authorization', () => {
    it('does not let a company deactivate bakeries', async () => {
        const company = await createCompany();
        const bakery = await createBakery();

        const response = await api().delete(`/v1/bakeries/${bakery.id}`).set('authorization', company.auth).expect(404);
        expect(response.body.code).toBe('route_not_found');
        await api().get(`/v1/bakeries/${bakery.id}`).expect(200);
    });

    it('always creates API keys for the caller company', async () => {
        const acme = await createCompany('Acme');
        const other = await createCompany('Other');

        // The old route took the company id from the URL
        await api()
            .post(`/v1/companies/${other.companyId}/api-keys`)
            .set('authorization', acme.auth)
            .send({ label: 'x' })
            .expect(404);

        const key = await createApiKey(acme.token);
        const stored = await prisma.companyApiKey.findUniqueOrThrow({ where: { id: key.id } });
        expect(stored.companyId).toBe(acme.companyId);
    });

    it('only lets admins manage API keys', async () => {
        const company = await createCompany();
        await prisma.companyUser.create({
            data: {
                companyId: company.companyId,
                name: 'Member',
                email: 'member@acme.example',
                passwordHash: await hashPassword('member-password-123'),
                role: 'member',
            },
        });
        const login = await api()
            .post('/v1/auth/login')
            .send({ email: 'member@acme.example', password: 'member-password-123' });

        const response = await api()
            .get('/v1/api-keys')
            .set('authorization', `Bearer ${login.body.data.accessToken}`)
            .expect(403);
        expect(response.body.code).toBe('forbidden');
    });

    it('hides orders from other companies', async () => {
        const acme = await createCompany('Acme');
        const other = await createCompany('Other');
        const bakery = await createBakery();
        const product = await createProduct(bakery.apiKey, { name: 'Pão de Queijo', price: '3.50' });
        const order = await api()
            .post('/v1/orders')
            .set('authorization', acme.auth)
            .send({ deliveryDate: tomorrow(), items: [{ productId: product.id, quantity: 1 }] })
            .expect(201);

        await api().get(`/v1/orders/${order.body.data.id}`).set('authorization', other.auth).expect(404);
        await api().post(`/v1/orders/${order.body.data.id}/cancel`).set('authorization', other.auth).expect(404);
        const list = await api().get('/v1/orders').set('authorization', other.auth).expect(200);
        expect(list.body.data).toEqual([]);
    });

    it('does not let a bakery edit another bakery products', async () => {
        const owner = await createBakery('Owner');
        const intruder = await createBakery('Intruder');
        const product = await createProduct(owner.apiKey, { name: 'Croissant', price: '8.90' });

        await api()
            .patch(`/v1/bakeries/me/products/${product.id}`)
            .set('x-api-key', intruder.apiKey)
            .send({ price: '0.01' })
            .expect(404);
        await api().delete(`/v1/bakeries/me/products/${product.id}`).set('x-api-key', intruder.apiKey).expect(404);
        const unchanged = await api().get(`/v1/products/${product.id}`).expect(200);
        expect(unchanged.body.data.price).toBe('8.90');
    });

    it('keeps contact and webhook details out of public bakery data', async () => {
        await createBakery('Padaria Pública', 'http://127.0.0.1:9/hook');
        const response = await api().get('/v1/bakeries').expect(200);
        expect(Object.keys(response.body.data[0]).sort()).toEqual(['createdAt', 'id', 'name', 'productCount']);
    });

    it('stores API keys as hashes and stops accepting revoked or rotated ones', async () => {
        const company = await createCompany();
        const key = await createApiKey(company.token);
        const stored = await prisma.companyApiKey.findUniqueOrThrow({ where: { id: key.id } });
        expect(stored.keyHash).not.toContain(key.key);

        await api().get('/v1/orders').set('x-api-key', key.key).expect(200);
        await api().delete(`/v1/api-keys/${key.id}`).set('authorization', company.auth).expect(204);
        await api().get('/v1/orders').set('x-api-key', key.key).expect(401);

        const bakery = await createBakery();
        const storedBakery = await prisma.bakery.findUniqueOrThrow({ where: { id: bakery.id } });
        expect(storedBakery.apiKeyHash).not.toContain(bakery.apiKey);
        const rotated = await api().post('/v1/bakeries/me/api-key').set('x-api-key', bakery.apiKey).expect(200);
        await api().get('/v1/bakeries/me').set('x-api-key', bakery.apiKey).expect(401);
        await api().get('/v1/bakeries/me').set('x-api-key', rotated.body.data.apiKey).expect(200);
    });
});
