import { describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { api, createBakery, createProduct } from './helpers.js';

describe('catalog', () => {
    it('returns the API key and webhook secret once, at registration', async () => {
        const bakery = await createBakery();
        expect(bakery.apiKey).toMatch(/^bak_[0-9a-f]{48}$/);
        expect(bakery.webhookSecret).toMatch(/^whsec_[0-9a-f]{64}$/);

        const profile = await api().get('/v1/bakeries/me').set('x-api-key', bakery.apiKey).expect(200);
        expect(JSON.stringify(profile.body)).not.toContain(bakery.webhookSecret);
    });

    it('lets a bakery publish products with exact prices', async () => {
        const bakery = await createBakery();
        const product = await createProduct(bakery.apiKey, { name: 'Pão de Queijo', price: '3.5' });
        expect(product.price).toBe('3.50');

        await api()
            .post('/v1/bakeries/me/products')
            .set('x-api-key', bakery.apiKey)
            .send({ name: 'Bolo', price: '1.999' })
            .expect(400);
    });

    it('compares a product across bakeries, cheapest first', async () => {
        const expensive = await createBakery('Expensive');
        const cheap = await createBakery('Cheap');
        await createProduct(expensive.apiKey, { name: 'Pão de Queijo Grande', price: '4.20' });
        await createProduct(cheap.apiKey, { name: 'Pão de queijo', price: '2.50' });
        await createProduct(cheap.apiKey, { name: 'Croissant', price: '8.90' });

        const response = await api().get('/v1/products/compare').query({ name: 'pão de QUEIJO' }).expect(200);
        expect(response.body.data.map((p: { price: string }) => p.price)).toEqual(['2.50', '4.20']);
    });

    it('hides inactive products and products from inactive bakeries', async () => {
        const open = await createBakery('Open');
        const closed = await createBakery('Closed');
        const removed = await createProduct(open.apiKey, { name: 'Removed', price: '1.00' });
        await createProduct(open.apiKey, { name: 'Visible', price: '1.00' });
        await createProduct(closed.apiKey, { name: 'From closed bakery', price: '1.00' });

        await api().delete(`/v1/bakeries/me/products/${removed.id}`).set('x-api-key', open.apiKey).expect(204);
        await api().delete('/v1/bakeries/me').set('x-api-key', closed.apiKey).expect(204);

        const response = await api().get('/v1/products').expect(200);
        expect(response.body.data.map((p: { name: string }) => p.name)).toEqual(['Visible']);
        expect(response.body.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    });

    it('refuses webhook URLs that point to internal addresses', async () => {
        const bakery = await createBakery();
        env.WEBHOOK_ALLOW_PRIVATE_URLS = false;
        try {
            for (const webhookUrl of [
                'https://169.254.169.254/latest/meta-data',
                'https://localhost/hook',
                'http://bakery.example.com',
            ]) {
                const response = await api()
                    .patch('/v1/bakeries/me')
                    .set('x-api-key', bakery.apiKey)
                    .send({ webhookUrl });
                expect(response.status, webhookUrl).toBe(422);
                expect(response.body.code).toBe('unsafe_webhook_url');
            }
        } finally {
            env.WEBHOOK_ALLOW_PRIVATE_URLS = true;
        }
    });

    it('answers 404 for ids that are not UUIDs', async () => {
        await api().get('/v1/products/not-a-uuid').expect(404);
        await api().get('/v1/bakeries/123').expect(404);
    });
});
