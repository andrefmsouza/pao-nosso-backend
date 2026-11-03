import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { z } from 'zod';

// Webhook URLs are chosen by bakeries, so the server must never be tricked into calling
// its own network (cloud metadata, databases, admin panels): classic SSRF.
const blockList = new BlockList();
const IPV4_RANGES: Array<[string, number]> = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
];
const IPV6_RANGES: Array<[string, number]> = [
    ['::', 128],
    ['::1', 128],
    ['64:ff9b::', 96],
    ['2001:db8::', 32],
    ['fc00::', 7],
    ['fe80::', 10],
    ['ff00::', 8],
];
for (const [network, prefix] of IPV4_RANGES) blockList.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of IPV6_RANGES) blockList.addSubnet(network, prefix, 'ipv6');

export function isPrivateAddress(address: string): boolean {
    // IPv4-mapped IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1) is checked as the IPv4 address it wraps
    const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
    if (dotted?.[1]) return isPrivateAddress(dotted[1]);
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
    if (hex?.[1] && hex[2]) {
        const high = parseInt(hex[1], 16);
        const low = parseInt(hex[2], 16);
        return isPrivateAddress([high >> 8, high & 255, low >> 8, low & 255].join('.'));
    }

    const family = isIP(address);
    if (family === 0) return true;
    return blockList.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export class UnsafeUrlError extends Error {
    override name = 'UnsafeUrlError';
}

const LOCAL_HOSTNAMES = /(^|\.)(localhost|local|internal|home\.arpa)$/i;

/** Static checks that need no network access. */
export function checkUrlShape(url: URL, allowPrivate: boolean): void {
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
        throw new UnsafeUrlError('Only http and https URLs are supported.');
    if (url.username || url.password) throw new UnsafeUrlError('URLs with credentials are not allowed.');
    if (allowPrivate) return;

    if (url.protocol !== 'https:') throw new UnsafeUrlError('Webhook URLs must use https.');
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (LOCAL_HOSTNAMES.test(hostname)) throw new UnsafeUrlError('Webhook URLs must point to a public host.');
    if (isIP(hostname) && isPrivateAddress(hostname))
        throw new UnsafeUrlError('Webhook URLs must point to a public address.');
}

/** Full check, including DNS resolution. Used when a URL is saved and again before each delivery. */
export async function assertPublicUrl(url: URL, allowPrivate: boolean): Promise<void> {
    checkUrlShape(url, allowPrivate);
    if (allowPrivate) return;

    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(hostname)) return;

    let addresses: LookupAddress[];
    try {
        addresses = await lookup(hostname, { all: true });
    } catch {
        throw new UnsafeUrlError(`Could not resolve ${hostname}.`);
    }
    if (addresses.some(({ address }) => isPrivateAddress(address))) {
        throw new UnsafeUrlError('Webhook URLs must point to a public address.');
    }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * DNS lookup for outgoing webhook requests that refuses private addresses at connection time.
 * Checking here, and not only when the URL is saved, also stops DNS rebinding.
 */
export function guardedLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error, []);
        const blocked = addresses.find(({ address }) => isPrivateAddress(address));
        if (blocked)
            return callback(new UnsafeUrlError(`Refusing to connect to private address ${blocked.address}.`), []);
        const [first] = addresses;
        if (!first) return callback(new UnsafeUrlError(`No addresses found for ${hostname}.`), []);
        if (options.all) return callback(null, addresses);
        return callback(null, first.address, first.family);
    });
}

export const webhookUrlSchema = z
    .url({ protocol: /^https?$/, message: 'Must be a valid http(s) URL.' })
    .max(2048)
    .transform((value) => new URL(value).toString());
