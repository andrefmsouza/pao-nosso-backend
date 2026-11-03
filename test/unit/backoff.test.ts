import { describe, expect, it } from 'vitest';
import { retryDelayMs } from '../../src/modules/webhooks/backoff.js';

const noJitter = () => 0.5;

describe('retryDelayMs', () => {
    it('doubles after each failure', () => {
        expect(retryDelayMs(1, noJitter)).toBe(30_000);
        expect(retryDelayMs(2, noJitter)).toBe(60_000);
        expect(retryDelayMs(3, noJitter)).toBe(120_000);
    });

    it('is capped at one hour', () => {
        expect(retryDelayMs(20, noJitter)).toBe(3_600_000);
    });

    it('adds up to 20% of jitter either way', () => {
        expect(retryDelayMs(1, () => 0)).toBe(24_000);
        expect(retryDelayMs(1, () => 1)).toBe(36_000);
    });
});
