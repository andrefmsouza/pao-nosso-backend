import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { withCheckDigits } from '../../src/lib/cnpj.js';
import { addDays, dateInZone } from '../../src/lib/time.js';

export const app = createApp();
export const api = () => request(app);

let sequence = 0;
/** A unique, valid CNPJ for each call. */
export function nextCnpj(): string {
    sequence += 1;
    return withCheckDigits(`${String(10_000_000 + sequence).padStart(8, '0')}0001`);
}

export const today = () => dateInZone(env.APP_TIMEZONE);
/** Always before the cutoff, whatever time the tests run. */
export const tomorrow = () => addDays(today(), 1);
export const yesterday = () => addDays(today(), -1);

export const PASSWORD = 'correct-horse-battery';

export async function createCompany(name = 'Acme') {
    const slug = `${name.toLowerCase().replace(/\W/g, '')}${++sequence}`;
    const response = await api()
        .post('/v1/companies')
        .send({
            companyName: name,
            cnpj: nextCnpj(),
            email: `admin@${slug}.example`,
            name: `${name} Admin`,
            password: PASSWORD,
        })
        .expect(201);
    const data = response.body.data as { token: string; company: { id: string }; user: { email: string } };
    return { token: data.token, companyId: data.company.id, email: data.user.email, auth: `Bearer ${data.token}` };
}

export async function createApiKey(adminToken: string, body: Record<string, unknown> = { label: 'Agent' }) {
    const response = await api()
        .post('/v1/api-keys')
        .set('authorization', `Bearer ${adminToken}`)
        .send({ password: PASSWORD, ...body })
        .expect(201);
    return response.body.data as {
        id: string;
        key: string;
        keyPrefix: string;
        maxOrderTotal: string | null;
        expiresAt: string | null;
    };
}

export async function createBakery(name = 'Padaria Teste', webhookUrl?: string) {
    const slug = `${name.toLowerCase().replace(/\W/g, '')}${++sequence}`;
    const response = await api()
        .post('/v1/bakeries')
        .send({ name, cnpj: nextCnpj(), email: `orders@${slug}.example`, ...(webhookUrl && { webhookUrl }) })
        .expect(201);
    const data = response.body.data as { bakery: { id: string }; apiKey: string; webhookSecret: string };
    return { id: data.bakery.id, apiKey: data.apiKey, webhookSecret: data.webhookSecret };
}

export async function createProduct(bakeryApiKey: string, body: { name: string; price: string; unit?: string }) {
    const response = await api().post('/v1/bakeries/me/products').set('x-api-key', bakeryApiKey).send(body).expect(201);
    return response.body.data as { id: string; price: string };
}
