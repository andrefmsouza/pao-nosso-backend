import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/lib/password.js';

describe('password hashing', () => {
    it('verifies the right password only', async () => {
        const hash = await hashPassword('correct-horse-battery');
        expect(hash.startsWith('scrypt$')).toBe(true);
        await expect(verifyPassword('correct-horse-battery', hash)).resolves.toBe(true);
        await expect(verifyPassword('wrong-password', hash)).resolves.toBe(false);
    });

    it('uses a different salt every time', async () => {
        expect(await hashPassword('same-password')).not.toBe(await hashPassword('same-password'));
    });

    it('rejects malformed hashes', async () => {
        await expect(verifyPassword('anything', 'not-a-hash')).resolves.toBe(false);
    });
});
