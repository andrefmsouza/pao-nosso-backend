import { describe, expect, it } from 'vitest';
import { addDays, dateInZone, isoDateSchema, zonedTimeToUtc } from '../../src/lib/time.js';

describe('zonedTimeToUtc', () => {
    it('converts São Paulo wall-clock time to UTC', () => {
        expect(zonedTimeToUtc('2026-11-03', 9, 'America/Sao_Paulo').toISOString()).toBe('2026-11-03T12:00:00.000Z');
    });

    it('follows daylight saving time', () => {
        expect(zonedTimeToUtc('2026-01-15', 9, 'America/New_York').toISOString()).toBe('2026-01-15T14:00:00.000Z');
        expect(zonedTimeToUtc('2026-07-15', 9, 'America/New_York').toISOString()).toBe('2026-07-15T13:00:00.000Z');
        // Clocks moved forward at 02:00 that morning
        expect(zonedTimeToUtc('2026-03-08', 9, 'America/New_York').toISOString()).toBe('2026-03-08T13:00:00.000Z');
    });
});

describe('dateInZone', () => {
    it('returns the local calendar date, not the UTC one', () => {
        const lateEveningInSaoPaulo = new Date('2026-11-03T02:00:00.000Z');
        expect(dateInZone('America/Sao_Paulo', lateEveningInSaoPaulo)).toBe('2026-11-02');
        expect(dateInZone('UTC', lateEveningInSaoPaulo)).toBe('2026-11-03');
    });
});

describe('addDays', () => {
    it('crosses months and leap days', () => {
        expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
        expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
        expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    });
});

describe('isoDateSchema', () => {
    it('rejects dates that do not exist', () => {
        expect(isoDateSchema.safeParse('2026-02-30').success).toBe(false);
        expect(isoDateSchema.safeParse('03/11/2026').success).toBe(false);
        expect(isoDateSchema.safeParse('2026-11-03').success).toBe(true);
    });
});
