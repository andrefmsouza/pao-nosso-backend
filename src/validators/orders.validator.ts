import { z } from 'zod';

export const placeOrderSchema = z.object({
    deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: YYYY-MM-DD'),
    items: z
        .array(
            z.object({
                productId: z.string().uuid(),
                quantity: z.number().int().positive(),
            })
        )
        .min(1, 'O pedido deve ter pelo menos 1 item.'),
});

export const orderFilterSchema = z.object({
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().positive().max(100).default(10),
    status: z.enum(['pending', 'confirmed', 'partial', 'failed', 'cancelled']).optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
});
