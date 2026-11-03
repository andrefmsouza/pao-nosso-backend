import { describe, expect, it } from 'vitest';
import { cnpjSchema, isValidCnpj, withCheckDigits } from '../../src/lib/cnpj.js';

describe('CNPJ', () => {
    it('accepts valid numeric CNPJs, with or without punctuation', () => {
        expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
        expect(isValidCnpj('11222333000181')).toBe(true);
    });

    it('accepts the alphanumeric format introduced in 2026', () => {
        // Example published by the Brazilian Federal Revenue Service
        expect(isValidCnpj('12.ABC.345/01DE-35')).toBe(true);
        expect(isValidCnpj('12abc34501de35')).toBe(true);
    });

    it('rejects wrong check digits, repeated digits and bad formats', () => {
        expect(isValidCnpj('11222333000182')).toBe(false);
        expect(isValidCnpj('00000000000000')).toBe(false);
        expect(isValidCnpj('1122233300018')).toBe(false);
        expect(isValidCnpj('12ABC34501DEAB')).toBe(false);
    });

    it('computes check digits', () => {
        expect(withCheckDigits('112223330001')).toBe('11222333000181');
    });

    it('normalizes the value it returns', () => {
        expect(cnpjSchema.parse('12.abc.345/01de-35')).toBe('12ABC34501DE35');
    });
});
