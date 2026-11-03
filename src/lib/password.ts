import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const KEY_LENGTH = 64;
// OWASP minimum for scrypt is N=2^17, r=8, p=1. Tests use a lower cost to stay fast.
const LOG_N = process.env.NODE_ENV === 'test' ? 10 : 17;
const BLOCK_SIZE = 8;
const PARALLELISM = 1;

function derive(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(password, salt, keyLength, options, (error, key) => (error ? reject(error) : resolve(key)));
    });
}

function options(logN: number, r: number, p: number): ScryptOptions {
    const N = 2 ** logN;
    return { N, r, p, maxmem: 256 * N * r };
}

/** Returns a self-describing hash: scrypt$logN$r$p$salt$key (base64url). */
export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await derive(password, salt, KEY_LENGTH, options(LOG_N, BLOCK_SIZE, PARALLELISM));
    return ['scrypt', LOG_N, BLOCK_SIZE, PARALLELISM, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
    const [algorithm, logN, r, p, salt, key] = stored.split('$');
    if (algorithm !== 'scrypt' || !logN || !r || !p || !salt || !key) return false;

    const expected = Buffer.from(key, 'base64url');
    const actual = await derive(
        password,
        Buffer.from(salt, 'base64url'),
        expected.length,
        options(Number(logN), Number(r), Number(p)),
    );
    return timingSafeEqual(actual, expected);
}

let dummyHash: Promise<string> | undefined;

/** Spends the same time as a real check, so login does not reveal which e-mails exist. */
export async function verifyAgainstDummy(password: string): Promise<false> {
    dummyHash ??= hashPassword('dummy-password-for-timing');
    await verifyPassword(password, await dummyHash);
    return false;
}
