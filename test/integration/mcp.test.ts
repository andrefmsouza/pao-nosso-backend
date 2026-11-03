import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, api, createApiKey, createBakery, createCompany, createProduct, tomorrow } from './helpers.js';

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

async function connect(apiKey: string) {
    const client = new Client({ name: 'test-agent', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { 'x-api-key': apiKey } },
    });
    await client.connect(transport);
    return client;
}

function parse(result: Awaited<ReturnType<Client['callTool']>>) {
    const [content] = result.content as Array<{ type: string; text: string }>;
    return JSON.parse(content?.text ?? 'null');
}

async function setup(maxOrderTotal: string | null = null) {
    const company = await createCompany();
    const key = await createApiKey(company.token, { label: 'Claude', maxOrderTotal });
    const forno = await createBakery('Forno');
    const central = await createBakery('Central');
    const cheap = await createProduct(forno.apiKey, { name: 'Pão de Queijo', price: '2.50' });
    await createProduct(central.apiKey, { name: 'Pão de Queijo Recheado', price: '4.90' });
    return { client: await connect(key.key), cheap };
}

describe('MCP server', () => {
    it('requires a company API key', async () => {
        await api().post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
        await api().get('/mcp').set('x-api-key', 'cpk_whatever').expect(405);
    });

    it('exposes the ordering tools', async () => {
        const { client } = await setup();
        const { tools } = await client.listTools();
        expect(tools.map((tool) => tool.name).sort()).toEqual([
            'cancel_order',
            'compare_prices',
            'get_order',
            'get_ordering_rules',
            'get_todays_orders',
            'list_bakeries',
            'list_orders',
            'place_order',
            'search_products',
        ]);
        expect(tools.find((tool) => tool.name === 'cancel_order')?.annotations?.destructiveHint).toBe(true);
        await client.close();
    });

    it('compares prices and places an idempotent order', async () => {
        const { client, cheap } = await setup();

        const prices = parse(
            await client.callTool({ name: 'compare_prices', arguments: { product_name: 'pão de queijo' } }),
        );
        expect(prices.map((product: { price: string }) => product.price)).toEqual(['2.50', '4.90']);

        const args = {
            delivery_date: tomorrow(),
            items: [{ product_id: cheap.id, quantity: 20 }],
            idempotency_key: 'breakfast-tomorrow',
        };
        const first = parse(await client.callTool({ name: 'place_order', arguments: args }));
        expect(first).toMatchObject({ replayed: false, order: { placedVia: 'mcp', total: '50.00' } });

        const retry = parse(await client.callTool({ name: 'place_order', arguments: args }));
        expect(retry).toMatchObject({ replayed: true, order: { id: first.order.id } });
        await client.close();
    });

    it('reports business rule violations as tool errors', async () => {
        const { client, cheap } = await setup('20.00');
        const result = await client.callTool({
            name: 'place_order',
            arguments: { delivery_date: tomorrow(), items: [{ product_id: cheap.id, quantity: 20 }] },
        });
        expect(result.isError).toBe(true);
        expect((result.content as Array<{ text: string }>)[0]?.text).toContain('up to 20.00');
        await client.close();
    });
});
