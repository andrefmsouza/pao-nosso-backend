import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-pao-nosso-signature';

/** Default window in which a signed webhook is accepted, to limit replays. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

const sign = (secret: string, timestamp: number, body: string) =>
    createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/** Builds the signature header: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`. */
export function signatureHeader(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)): string {
    return `t=${timestamp},v1=${sign(secret, timestamp, body)}`;
}

/**
 * Reference implementation for bakeries. Verify against the raw request body,
 * before parsing it as JSON.
 */
export function verifySignature(
    secret: string,
    body: string,
    header: string | undefined,
    { toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS, now = Date.now() } = {},
): boolean {
    if (!header) return false;
    const fields = new Map(header.split(',').map((part) => part.trim().split('=', 2) as [string, string]));
    const timestamp = Number(fields.get('t'));
    const received = fields.get('v1');
    if (!Number.isInteger(timestamp) || !received) return false;
    if (Math.abs(now / 1000 - timestamp) > toleranceSeconds) return false;

    const expected = Buffer.from(sign(secret, timestamp, body), 'hex');
    const actual = Buffer.from(received, 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}
