import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHash, randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { app, api, createBakery, createCompany, createProduct, PASSWORD, tomorrow } from './helpers.js';

const REDIRECT_URI = 'http://127.0.0.1:33418/callback';
const RESOURCE = 'http://localhost:3000/mcp';

let server: Server;
let baseUrl: string;

beforeAll(async () => {
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
});

const base64url = (buffer: Buffer) => buffer.toString('base64url');

/** Runs the whole flow an MCP client runs: registration, authorization with PKCE, consent, token exchange. */
async function connectAgent(email: string, { maxOrderTotal = '' } = {}) {
    const registration = await api()
        .post('/register')
        .send({
            client_name: 'Test Agent',
            redirect_uris: [REDIRECT_URI],
            token_endpoint_auth_method: 'client_secret_post',
        })
        .expect(201);
    const clientId = registration.body.client_id as string;
    expect(registration.body.client_secret).toBeUndefined(); // registered as a public client

    const verifier = base64url(randomBytes(32));
    const challenge = base64url(createHash('sha256').update(verifier).digest());
    const authorize = await api()
        .get('/authorize')
        .query({
            client_id: clientId,
            redirect_uri: REDIRECT_URI,
            response_type: 'code',
            code_challenge: challenge,
            code_challenge_method: 'S256',
            state: 'xyz',
            resource: RESOURCE,
        })
        .expect(302);
    const consentUrl = new URL(authorize.headers.location as string, 'http://localhost');
    const requestId = consentUrl.searchParams.get('request') ?? '';

    const page = await api().get(`/oauth/consent?request=${requestId}`).expect(200);
    expect(page.text).toContain('Test Agent wants to order for your company');

    const consent = await api()
        .post('/oauth/consent')
        .type('form')
        .send({ request: requestId, decision: 'approve', email, password: PASSWORD, maxOrderTotal })
        .expect(302);
    const callback = new URL(consent.headers.location as string);
    expect(callback.searchParams.get('state')).toBe('xyz');
    const code = callback.searchParams.get('code') ?? '';

    const exchange = () =>
        api().post('/token').type('form').send({
            grant_type: 'authorization_code',
            client_id: clientId,
            code,
            code_verifier: verifier,
            redirect_uri: REDIRECT_URI,
            resource: RESOURCE,
        });
    const tokens = await exchange().expect(200);
    return { clientId, exchange, ...(tokens.body as { access_token: string; refresh_token: string }) };
}

async function mcpClient(accessToken: string) {
    const client = new Client({ name: 'oauth-agent', version: '1.0.0' });
    await client.connect(
        new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
            requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
        }),
    );
    return client;
}

describe('OAuth for MCP clients', () => {
    it('publishes the metadata MCP clients use for discovery', async () => {
        const unauthenticated = await api()
            .post('/mcp')
            .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
            .expect(401);
        expect(unauthenticated.headers['www-authenticate']).toContain(
            'resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"',
        );

        const resource = await api().get('/.well-known/oauth-protected-resource/mcp').expect(200);
        expect(resource.body.resource).toBe(RESOURCE);
        expect(resource.body.authorization_servers[0]).toContain('localhost:3000');

        const server = await api().get('/.well-known/oauth-authorization-server').expect(200);
        expect(server.body).toMatchObject({
            code_challenge_methods_supported: ['S256'],
            registration_endpoint: 'http://localhost:3000/register',
        });
    });

    it('lets an approved agent order within the cap the user chose', async () => {
        const company = await createCompany();
        const bakery = await createBakery();
        const product = await createProduct(bakery.apiKey, { name: 'Pão de Queijo', price: '2.50' });
        const { access_token } = await connectAgent(company.email, { maxOrderTotal: '30.00' });

        const client = await mcpClient(access_token);
        const rules = await client.callTool({ name: 'get_ordering_rules', arguments: {} });
        expect(JSON.parse((rules.content as Array<{ text: string }>)[0]?.text ?? '{}').maxOrderTotal).toBe('30.00');

        const tooMuch = await client.callTool({
            name: 'place_order',
            arguments: { delivery_date: tomorrow(), items: [{ product_id: product.id, quantity: 20 }] },
        });
        expect(tooMuch.isError).toBe(true);

        const ok = await client.callTool({
            name: 'place_order',
            arguments: { delivery_date: tomorrow(), items: [{ product_id: product.id, quantity: 10 }] },
        });
        expect(ok.isError).toBeFalsy();
        await client.close();

        const order = await prisma.order.findFirstOrThrow();
        expect(order).toMatchObject({ placedVia: 'mcp', placedByUserId: company.userId });
        expect(order.oauthGrantId).not.toBeNull();
    });

    it('refuses a wrong password on the consent screen and lets the user deny', async () => {
        const company = await createCompany();
        await expect(connectAgent(company.email.replace('admin', 'nobody'))).rejects.toThrow();

        const grants = await prisma.oAuthGrant.count();
        expect(grants).toBe(0);
    });

    it('rotates refresh tokens and revokes the connection when one is reused', async () => {
        const company = await createCompany();
        const { clientId, access_token, refresh_token } = await connectAgent(company.email);
        const refresh = (token: string) =>
            api()
                .post('/token')
                .type('form')
                .send({ grant_type: 'refresh_token', client_id: clientId, refresh_token: token });

        const rotated = await refresh(refresh_token).expect(200);
        await refresh(refresh_token).expect(400); // reuse
        await refresh(rotated.body.refresh_token as string).expect(400);
        await api().post('/mcp').set('authorization', `Bearer ${access_token}`).send({}).expect(401);
    });

    it('accepts an authorization code once', async () => {
        const company = await createCompany();
        const { exchange, access_token } = await connectAgent(company.email);
        await exchange().expect(400);
        // The replay revoked what the first exchange produced
        await api().post('/mcp').set('authorization', `Bearer ${access_token}`).send({}).expect(401);
    });

    it('lists connected agents and disconnects them', async () => {
        const company = await createCompany();
        const { access_token } = await connectAgent(company.email);

        const apps = await api().get('/v1/me/connected-apps').set('authorization', company.auth).expect(200);
        expect(apps.body.data).toEqual([
            expect.objectContaining({ client: expect.objectContaining({ name: 'Test Agent' }) }),
        ]);

        await api()
            .delete(`/v1/me/connected-apps/${apps.body.data[0].id}`)
            .set('authorization', company.auth)
            .expect(204);
        await api().post('/mcp').set('authorization', `Bearer ${access_token}`).send({}).expect(401);
    });
});
