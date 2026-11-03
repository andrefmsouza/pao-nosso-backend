import http from 'node:http';
import https from 'node:https';
import { guardedLookup } from './safe-url.js';

const MAX_RESPONSE_BYTES = 1024;

export interface PostResult {
    ok: boolean;
    status: number | null;
    error?: string;
}

interface PostOptions {
    headers: Record<string, string>;
    timeoutMs: number;
    allowPrivate: boolean;
}

/**
 * Minimal POST for webhooks: never follows redirects, resolves DNS through the SSRF guard,
 * enforces a total timeout and reads at most 1 KB of the response.
 */
export function postJson(
    url: URL,
    body: string,
    { headers, timeoutMs, allowPrivate }: PostOptions,
): Promise<PostResult> {
    return new Promise((resolve) => {
        const client = url.protocol === 'https:' ? https : http;
        const request = client.request(
            url,
            {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'content-length': String(Buffer.byteLength(body)),
                    'user-agent': 'PaoNosso-Webhooks/2.0',
                    ...headers,
                },
                signal: AbortSignal.timeout(timeoutMs),
                ...(allowPrivate ? {} : { lookup: guardedLookup }),
            },
            (response) => {
                let received = 0;
                response.on('data', (chunk: Buffer) => {
                    received += chunk.length;
                    if (received > MAX_RESPONSE_BYTES) response.destroy();
                });
                const finish = () => {
                    const status = response.statusCode ?? null;
                    const ok = status !== null && status >= 200 && status < 300;
                    resolve(ok ? { ok, status } : { ok, status, error: `Bakery responded with HTTP ${status}` });
                };
                response.on('end', finish);
                response.on('close', finish);
            },
        );
        request.on('error', (error) => {
            const timedOut = error.name === 'AbortError' || error.name === 'TimeoutError';
            const message = timedOut ? `Timed out after ${timeoutMs} ms` : error.message;
            resolve({ ok: false, status: null, error: message });
        });
        request.end(body);
    });
}
