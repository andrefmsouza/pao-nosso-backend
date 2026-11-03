import { describe, expect, it } from 'vitest';
import { signatureHeader, verifySignature } from '../../src/modules/webhooks/signature.js';

const secret = 'whsec_test';
const body = JSON.stringify({ id: 'evt_1', type: 'order.placed' });

describe('webhook signatures', () => {
    it('verifies a fresh signature', () => {
        expect(verifySignature(secret, body, signatureHeader(secret, body))).toBe(true);
    });

    it('rejects a changed body or the wrong secret', () => {
        const header = signatureHeader(secret, body);
        expect(verifySignature(secret, body.replace('placed', 'cancelled'), header)).toBe(false);
        expect(verifySignature('whsec_other', body, header)).toBe(false);
    });

    it('rejects old signatures, to limit replays', () => {
        const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
        expect(verifySignature(secret, body, signatureHeader(secret, body, tenMinutesAgo))).toBe(false);
    });

    it('rejects missing or malformed headers', () => {
        for (const header of [undefined, '', 'v1=abc', 't=abc,v1=def', 't=1700000000']) {
            expect(verifySignature(secret, body, header)).toBe(false);
        }
    });
});
