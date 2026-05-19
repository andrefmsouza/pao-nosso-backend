import { z } from 'zod';

export const productSchema = z.object({
    name: z.string().min(2),
    description: z.string().optional(),
    price: z.number().positive(),
    unit: z.enum(['un', 'kg', 'slice']).default('un'),
    photoUrl: z.string().url().optional(),
});

export const productFilterSchema = z.object({
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().positive().max(100).default(20),
    bakeryId: z.string().uuid().optional(),
    search: z.string().optional(),
    unit: z.enum(['un', 'kg', 'slice']).optional(),
});
