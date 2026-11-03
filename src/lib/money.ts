import { Prisma } from '@prisma/client';
import { z } from 'zod';

export type Money = Prisma.Decimal;

export const toMoney = (value: Prisma.Decimal.Value): Money => new Prisma.Decimal(value);

/** Money leaves the API as a string with two decimals ("12.50"), never as a float. */
export const formatMoney = (value: Prisma.Decimal.Value): string => toMoney(value).toFixed(2);

const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;

/** Accepts "3.50" or 3.5 and returns the normalized string. Rejects zero, negatives and more than 2 decimals. */
export const moneySchema = z.union([z.string(), z.number()]).transform((value, ctx) => {
    const text = typeof value === 'number' ? String(value) : value.trim();
    if (!AMOUNT.test(text) || Number(text) <= 0) {
        ctx.addIssue({
            code: 'custom',
            message: 'Must be a positive amount with up to 2 decimal places, like "3.50".',
        });
        return z.NEVER;
    }
    return toMoney(text).toFixed(2);
});
