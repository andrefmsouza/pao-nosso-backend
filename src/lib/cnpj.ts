import { z } from 'zod';

// CNPJ is the Brazilian company registry number. Since July 2026 the first 12 characters
// can be letters as well as digits; the 2 check digits stay numeric.
const FORMAT = /^[0-9A-Z]{12}[0-9]{2}$/;

export const normalizeCnpj = (value: string): string => value.replace(/[.\-/\s]/g, '').toUpperCase();

function checkDigit(base: string): number {
    let sum = 0;
    let weight = 2;
    for (let i = base.length - 1; i >= 0; i--) {
        // Digits and letters share one rule: ASCII code minus 48 ("0" = 0, "A" = 17)
        sum += (base.charCodeAt(i) - 48) * weight;
        weight = weight === 9 ? 2 : weight + 1;
    }
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
}

/** Appends both check digits to a 12-character CNPJ base. */
export function withCheckDigits(base: string): string {
    const first = checkDigit(base);
    return `${base}${first}${checkDigit(`${base}${first}`)}`;
}

export function isValidCnpj(value: string): boolean {
    const cnpj = normalizeCnpj(value);
    if (!FORMAT.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
    return withCheckDigits(cnpj.slice(0, 12)) === cnpj;
}

export const cnpjSchema = z.string().transform(normalizeCnpj).refine(isValidCnpj, 'Invalid CNPJ.');
