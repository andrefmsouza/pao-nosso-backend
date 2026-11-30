import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { formatMoney, moneySchema } from '../../lib/money.js';
import { prisma } from '../../lib/prisma.js';
import { searchKey } from '../../lib/search.js';
import { pageMeta, paginationSchema } from '../../lib/validation.js';

const unitSchema = z.enum(['un', 'kg', 'slice']);
const productFields = {
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).nullable(),
    price: moneySchema,
    photoUrl: z
        .url({ protocol: /^https$/, message: 'Must be an https URL.' })
        .max(2048)
        .nullable(),
};

export const createProductSchema = z.object({
    ...productFields,
    description: productFields.description.optional(),
    photoUrl: productFields.photoUrl.optional(),
    unit: unitSchema.default('un'),
});

export const updateProductSchema = z
    .object({ ...productFields, unit: unitSchema })
    .partial()
    .refine((input) => Object.keys(input).length > 0, 'Send at least one field to update.');

export const listProductsSchema = paginationSchema.extend({
    bakeryId: z.uuid().optional(),
    search: z.string().trim().min(1).max(100).optional(),
    unit: unitSchema.optional(),
});

export const compareProductsSchema = z.object({ name: z.string().trim().min(2).max(100) });

const productSelect = {
    id: true,
    name: true,
    description: true,
    price: true,
    unit: true,
    photoUrl: true,
    bakery: { select: { id: true, name: true } },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

const toProduct = (product: ProductRow) => ({ ...product, price: formatMoney(product.price) });

/** Products customers can order: active, from an active bakery the platform approved. */
export const available: Prisma.ProductWhereInput = { active: true, bakery: { active: true, status: 'approved' } };

/** Accent- and case-insensitive: "pao de queijo" finds "Pão de Queijo". */
const nameMatches = (text: string): Prisma.ProductWhereInput => ({ searchName: { contains: searchKey(text) } });

export async function listProducts({ bakeryId, search, unit, ...pagination }: z.infer<typeof listProductsSchema>) {
    const where: Prisma.ProductWhereInput = {
        ...available,
        ...(bakeryId && { bakeryId }),
        ...(unit && { unit }),
        ...(search && nameMatches(search)),
    };
    const [rows, total] = await prisma.$transaction([
        prisma.product.findMany({
            where,
            select: productSelect,
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            skip: (pagination.page - 1) * pagination.pageSize,
            take: pagination.pageSize,
        }),
        prisma.product.count({ where }),
    ]);
    return { data: rows.map(toProduct), meta: pageMeta(pagination, total) };
}

/** Same product across bakeries, cheapest first. */
export async function compareProducts({ name }: z.infer<typeof compareProductsSchema>) {
    const rows = await prisma.product.findMany({
        where: { ...available, ...nameMatches(name) },
        select: productSelect,
        orderBy: [{ price: 'asc' }, { name: 'asc' }],
        take: 50,
    });
    return rows.map(toProduct);
}

export async function getProduct(id: string) {
    const product = await prisma.product.findFirst({ where: { id, ...available }, select: productSelect });
    if (!product) throw notFound('Product');
    return toProduct(product);
}

export async function createProduct(bakeryId: string, input: z.infer<typeof createProductSchema>) {
    const product = await prisma.product.create({
        data: { ...input, searchName: searchKey(input.name), bakeryId },
        select: productSelect,
    });
    return toProduct(product);
}

export async function updateProduct(bakeryId: string, productId: string, input: z.infer<typeof updateProductSchema>) {
    const { count } = await prisma.product.updateMany({
        where: { id: productId, bakeryId, active: true },
        data: { ...input, ...(input.name && { searchName: searchKey(input.name) }) },
    });
    if (count === 0) throw notFound('Product');
    return toProduct(await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: productSelect }));
}

export async function deactivateProduct(bakeryId: string, productId: string): Promise<void> {
    const { count } = await prisma.product.updateMany({
        where: { id: productId, bakeryId, active: true },
        data: { active: false },
    });
    if (count === 0) throw notFound('Product');
}
