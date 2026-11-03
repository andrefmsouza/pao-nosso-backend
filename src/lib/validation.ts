import { z } from 'zod';
import { notFound } from './errors.js';

export const paginationSchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type Pagination = z.infer<typeof paginationSchema>;

export function pageMeta({ page, pageSize }: Pagination, total: number) {
    return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

/** Route ids that are not UUIDs can never match a record, so they are reported as not found. */
export function parseId(value: unknown, resource: string): string {
    const result = z.uuid().safeParse(value);
    if (!result.success) throw notFound(resource);
    return result.data;
}
