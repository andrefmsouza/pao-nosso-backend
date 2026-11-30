// Pretends to be the bakeries from the seed: receives their webhooks on
// http://localhost:4000/bakeries/<slug>/webhooks and checks every signature.
// "Padaria Central" fails the first two attempts of each event, to show retries.
// After receiving an order, each bakery answers it through the API, like a real bakery system would:
// most orders are accepted, and orders above R$ 200 at "Padaria Central" are rejected.
import http from 'node:http';
import { verifySignature, SIGNATURE_HEADER } from '../src/modules/webhooks/signature.js';
import { DEMO_BAKERIES, DEMO_BAKERY_PORT } from '../prisma/demo-data.js';

interface WebhookBody {
    type: string;
    data: {
        order: {
            id: string;
            deliveryDate: string;
            company: { name: string };
            items?: Array<{ name: string; quantity: number }>;
            total?: string;
        };
    };
}

const API_URL = process.env.DEMO_API_URL ?? 'http://localhost:3000';

async function answer(bakery: (typeof DEMO_BAKERIES)[number], order: WebhookBody['data']['order']) {
    const reject = bakery.flaky && Number(order.total ?? 0) > 200;
    const response = await fetch(`${API_URL}/v1/bakeries/me/orders/${order.id}/${reject ? 'reject' : 'accept'}`, {
        method: 'POST',
        headers: { 'x-api-key': bakery.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(reject ? { reason: 'We cannot bake that much by tomorrow morning.' } : {}),
    });
    console.log(`[${bakery.name}] ${reject ? 'rejected' : 'accepted'} order ${order.id} (HTTP ${response.status})`);
}

const server = http.createServer((req, res) => {
    const match = /^\/bakeries\/([\w-]+)\/webhooks$/.exec(req.url ?? '');
    const bakery = DEMO_BAKERIES.find((candidate) => candidate.slug === match?.[1]);
    if (req.method !== 'POST' || !bakery) {
        res.writeHead(404).end();
        return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
        // Verify the raw body, before parsing it
        const rawBody = Buffer.concat(chunks).toString('utf8');
        const signature = req.headers[SIGNATURE_HEADER];
        if (!verifySignature(bakery.webhookSecret, rawBody, typeof signature === 'string' ? signature : undefined)) {
            console.log(`[${bakery.name}] rejected a webhook with an invalid signature`);
            res.writeHead(401).end();
            return;
        }

        const attempt = Number(req.headers['x-pao-nosso-attempt'] ?? 1);
        if (bakery.flaky && attempt < 3) {
            console.log(`[${bakery.name}] simulating an outage (attempt ${attempt}), answering 503`);
            res.writeHead(503).end();
            return;
        }

        const event = JSON.parse(rawBody) as WebhookBody;
        const { order } = event.data;
        const items = order.items?.map((item) => `${item.quantity}x ${item.name}`).join(', ');
        console.log(
            `[${bakery.name}] ${event.type} from ${order.company.name} for ${order.deliveryDate}` +
                (items ? `: ${items} (R$ ${order.total})` : ''),
        );
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}');

        // Answer after acknowledging the webhook: the webhook itself should return fast
        if (event.type === 'order.placed') {
            setTimeout(() => {
                answer(bakery, order).catch((error: unknown) =>
                    console.error(`[${bakery.name}] could not answer`, error),
                );
            }, 1_000);
        }
    });
});

server.listen(DEMO_BAKERY_PORT, () => {
    console.log(`Demo bakeries listening on http://localhost:${DEMO_BAKERY_PORT}`);
});
