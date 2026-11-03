import { describe, expect, it } from 'vitest';
import { checkUrlShape, isPrivateAddress } from '../../src/modules/webhooks/safe-url.js';

describe('isPrivateAddress', () => {
    it('flags loopback, private, link-local and metadata addresses', () => {
        const addresses = ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254', '0.0.0.0'];
        for (const address of [...addresses, '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
            expect(isPrivateAddress(address), address).toBe(true);
        }
    });

    it('allows public addresses', () => {
        for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
            expect(isPrivateAddress(address), address).toBe(false);
        }
    });
});

describe('checkUrlShape', () => {
    const check = (url: string) => () => checkUrlShape(new URL(url), false);

    it('accepts public https URLs', () => {
        expect(check('https://bakery.example.com/webhooks')).not.toThrow();
    });

    it('rejects plain http, local hosts, private IPs and credentials', () => {
        expect(check('http://bakery.example.com/webhooks')).toThrow(/https/);
        expect(check('https://localhost/hook')).toThrow(/public/);
        expect(check('https://printer.local/hook')).toThrow(/public/);
        expect(check('https://169.254.169.254/latest/meta-data')).toThrow(/public/);
        expect(check('https://[::1]/hook')).toThrow(/public/);
        expect(check('https://user:secret@bakery.example.com/hook')).toThrow(/credentials/);
    });

    it('allows local URLs only when explicitly enabled', () => {
        expect(() => checkUrlShape(new URL('http://localhost:4000/hook'), true)).not.toThrow();
    });
});
