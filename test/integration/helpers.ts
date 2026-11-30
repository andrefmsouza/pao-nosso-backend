import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { withCheckDigits } from '../../src/lib/cnpj.js';
import { prisma } from '../../src/lib/prisma.js';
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

/**
 * Signs up a company. Its admin is marked as verified unless `verified: false`,
 * because most tests are not about e-mail verification (that flow has its own tests).
 */
export async function createCompany(name = 'Acme', { verified = true } = {}) {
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
    const data = response.body.data as {
        accessToken: string;
        refreshToken: string;
        company: { id: string };
        user: { id: string; email: string };
    };
    if (verified) {
        await prisma.companyUser.update({ where: { id: data.user.id }, data: { emailVerifiedAt: new Date() } });
    }
    return {
        token: data.accessToken,
        refreshToken: data.refreshToken,
        companyId: data.company.id,
        userId: data.user.id,
        email: data.user.email,
        auth: `Bearer ${data.accessToken}`,
    };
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

/** Registers a bakery and approves it, unless `approved: false` (the approval flow has its own tests). */
export async function createBakery(name = 'Padaria Teste', webhookUrl?: string, { approved = true } = {}) {
    const slug = `${name.toLowerCase().replace(/\W/g, '')}${++sequence}`;
    const response = await api()
        .post('/v1/bakeries')
        .send({ name, cnpj: nextCnpj(), email: `orders@${slug}.example`, ...(webhookUrl && { webhookUrl }) })
        .expect(201);
    const data = response.body.data as { bakery: { id: string }; apiKey: string; webhookSecret: string };
    if (approved) await prisma.bakery.update({ where: { id: data.bakery.id }, data: { status: 'approved' } });
    return { id: data.bakery.id, apiKey: data.apiKey, webhookSecret: data.webhookSecret };
}

export async function createProduct(bakeryApiKey: string, body: { name: string; price: string; unit?: string }) {
    const response = await api().post('/v1/bakeries/me/products').set('x-api-key', bakeryApiKey).send(body).expect(201);
    return response.body.data as { id: string; price: string };
}

/** The single-use token in the latest e-mail sent to this address (verification, invitation, reset). */
export async function tokenFromLatestEmail(to: string): Promise<string> {
    const email = await prisma.emailMessage.findFirstOrThrow({ where: { to }, orderBy: { createdAt: 'desc' } });
    const match = /token=([\w%-]+)/.exec(email.text ?? '');
    if (!match?.[1]) throw new Error(`No token in the e-mail "${email.subject}"`);
    return decodeURIComponent(match[1]);
}
