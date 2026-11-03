import { describe, expect, it } from 'vitest';
import { formatMoney, moneySchema, toMoney } from '../../src/lib/money.js';

describe('moneySchema', () => {
    it('normalizes strings and numbers to two decimals', () => {
        expect(moneySchema.parse('3.5')).toBe('3.50');
        expect(moneySchema.parse(3.5)).toBe('3.50');
        expect(moneySchema.parse('12')).toBe('12.00');
    });

    it('rejects zero, negatives, extra decimals and float noise', () => {
        for (const value of ['0', '-1', '1.234', 'abc', 0.1 + 0.2]) {
            expect(moneySchema.safeParse(value).success).toBe(false);
        }
    });
});

describe('money arithmetic', () => {
    it('is exact, unlike floating point', () => {
        expect(0.1 * 3).not.toBe(0.3);
        expect(formatMoney(toMoney('0.10').mul(3))).toBe('0.30');
        expect(formatMoney(toMoney('0.80').mul(3).add(toMoney('2.50').mul(7)))).toBe('19.90');
    });
});
