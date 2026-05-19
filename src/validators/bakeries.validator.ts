import { z } from 'zod';

export const bakeryRegisterSchema = z.object({
    name: z.string().min(2),
    cnpj: z.string().length(14, 'CNPJ deve ter 14 dígitos'),
    email: z.string().email(),
    webhookUrl: z.string().url().optional(),
});

export const bakeryUpdateSchema = z.object({
    name: z.string().min(2).optional(),
    email: z.string().email().optional(),
    webhookUrl: z.string().url().nullable().optional(),
});

export const bakeryFilterSchema = z.object({
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().positive().max(100).default(10),
    name: z.string().optional(),
});
