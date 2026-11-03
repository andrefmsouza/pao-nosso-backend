import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ReceivedWebhook {
    headers: http.IncomingHttpHeaders;
    rawBody: string;
    body: { id: string; type: string; data: { order: Record<string, unknown> } };
}

/** A local HTTP server that records webhooks and answers with the status the test chooses. */
export async function startReceiver() {
    const received: ReceivedWebhook[] = [];
    let status = 200;

    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            received.push({ headers: req.headers, rawBody, body: JSON.parse(rawBody) as ReceivedWebhook['body'] });
            res.writeHead(status).end();
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    return {
        url: `http://127.0.0.1:${port}/webhooks`,
        received,
        respondWith(code: number) {
            status = code;
        },
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
}
