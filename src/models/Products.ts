import { prisma } from '../config/prisma';
import { productSchema, productFilterSchema } from '../validators/products.validator';

export class Products {
    static async create(data: any): Promise<any> {
        const { bakeryId } = data;
        const validated = productSchema.parse(data);

        const bakery = await prisma.bakery.findFirst({ where: { id: bakeryId, active: true } });
        if (!bakery) throw { status: 404, message: 'Padaria não encontrada.' };

        const product = await prisma.product.create({
            data: { ...validated, bakeryId } as any,
            select: { id: true, name: true, price: true, unit: true, active: true },
        });
        return product;
    }

    static async list(data: any): Promise<any> {
        const { page, pageSize, bakeryId, search, unit } = productFilterSchema.parse(data);
        const skip = (page - 1) * pageSize;

        const where: any = { active: true };
        if (bakeryId) where.bakeryId = bakeryId;
        if (search) where.name = { contains: search, mode: 'insensitive' };
        if (unit) where.unit = unit;

        const [items, total] = await prisma.$transaction([
            prisma.product.findMany({
                where,
                select: {
                    id: true,
                    name: true,
                    description: true,
                    price: true,
                    unit: true,
                    photoUrl: true,
                    bakery: { select: { id: true, name: true } },
                },
                skip,
                take: pageSize,
                orderBy: { name: 'asc' },
            }),
            prisma.product.count({ where }),
        ]);

        return { data: items, page, totalPages: Math.ceil(total / pageSize), total };
    }

    static async read(data: any): Promise<any> {
        const { id } = data;
        const product = await prisma.product.findFirst({
            where: { id, active: true },
            select: {
                id: true,
                name: true,
                description: true,
                price: true,
                unit: true,
                photoUrl: true,
                createdAt: true,
                bakery: { select: { id: true, name: true } },
            },
        });
        if (!product) throw { status: 404, message: 'Produto não encontrado.' };
        return product;
    }

    static async update(data: any): Promise<any> {
        const { id, bakeryId } = data;
        const validated = productSchema.partial().parse(data);

        const product = await prisma.product.findFirst({ where: { id, bakeryId, active: true } });
        if (!product) throw { status: 404, message: 'Produto não encontrado.' };

        await prisma.product.update({ where: { id }, data: validated });
        return {};
    }

    static async delete(data: any): Promise<any> {
        const { id, bakeryId } = data;
        const product = await prisma.product.findFirst({ where: { id, bakeryId, active: true } });
        if (!product) throw { status: 404, message: 'Produto não encontrado.' };
        await prisma.product.update({ where: { id }, data: { active: false } });
        return {};
    }

    // Busca produtos pelo nome em todas as padarias, ordenados por preço crescente.
    static async compare(data: any): Promise<any> {
        const { productName } = data;
        if (!productName) throw { status: 400, message: 'productName é obrigatório.' };

        const products = await prisma.product.findMany({
            where: {
                active: true,
                name: { contains: productName, mode: 'insensitive' },
            },
            select: {
                id: true,
                name: true,
                price: true,
                unit: true,
                bakery: { select: { id: true, name: true } },
            },
            orderBy: { price: 'asc' },
        });

        return products.map((p) => ({
            productId: p.id,
            productName: p.name,
            bakeryId: p.bakery.id,
            bakeryName: p.bakery.name,
            price: p.price,
            unit: p.unit,
        }));
    }
}
