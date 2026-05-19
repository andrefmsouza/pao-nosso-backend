import crypto from 'crypto';
import { prisma } from '../config/prisma';
import { bakeryRegisterSchema, bakeryUpdateSchema, bakeryFilterSchema } from '../validators/bakeries.validator';

export class Bakeries {
    static generateApiKey(): string {
        return 'bak_' + crypto.randomBytes(24).toString('hex');
    }

    static generateWebhookSecret(): string {
        return crypto.randomBytes(32).toString('hex');
    }

    static async register(data: any): Promise<any> {
        const validated = bakeryRegisterSchema.parse(data);

        const existing = await prisma.bakery.findFirst({
            where: { OR: [{ email: validated.email }, { cnpj: validated.cnpj }], active: true },
        });
        if (existing) throw { status: 400, message: 'Já existe uma padaria com este e-mail ou CNPJ.' };

        const apiKey = Bakeries.generateApiKey();
        const webhookSecret = Bakeries.generateWebhookSecret();

        const bakery = await prisma.bakery.create({
            data: {
                name: validated.name,
                cnpj: validated.cnpj,
                email: validated.email,
                apiKey,
                webhookUrl: validated.webhookUrl ?? null,
                webhookSecret,
            },
            select: { id: true, name: true, email: true, apiKey: true },
        });

        return bakery;
    }

    static async list(data: any): Promise<any> {
        const { page, pageSize, name } = bakeryFilterSchema.parse(data);
        const skip = (page - 1) * pageSize;

        const where: any = { active: true };
        if (name) where.name = { contains: name, mode: 'insensitive' };

        const [items, total] = await prisma.$transaction([
            prisma.bakery.findMany({
                where,
                select: {
                    id: true,
                    name: true,
                    email: true,
                    webhookUrl: true,
                    createdAt: true,
                    _count: { select: { products: { where: { active: true } } } },
                },
                skip,
                take: pageSize,
                orderBy: { name: 'asc' },
            }),
            prisma.bakery.count({ where }),
        ]);

        return {
            data: items.map((b) => ({ ...b, productCount: b._count.products, _count: undefined })),
            page,
            totalPages: Math.ceil(total / pageSize),
            total,
        };
    }

    static async read(data: any): Promise<any> {
        const { id } = data;
        const bakery = await prisma.bakery.findFirst({
            where: { id, active: true },
            select: {
                id: true,
                name: true,
                cnpj: true,
                email: true,
                webhookUrl: true,
                createdAt: true,
                _count: { select: { products: { where: { active: true } } } },
            },
        });
        if (!bakery) throw { status: 404, message: 'Padaria não encontrada.' };
        return { ...bakery, productCount: bakery._count.products, _count: undefined };
    }

    static async update(data: any): Promise<any> {
        const { id, bakeryData } = data;
        const validated = bakeryUpdateSchema.parse(bakeryData);

        const bakery = await prisma.bakery.findFirst({ where: { id, active: true } });
        if (!bakery) throw { status: 404, message: 'Padaria não encontrada.' };

        await prisma.bakery.update({ where: { id }, data: validated });
        return {};
    }

    static async delete(data: any): Promise<any> {
        const { id } = data;
        const bakery = await prisma.bakery.findFirst({ where: { id, active: true } });
        if (!bakery) throw { status: 404, message: 'Padaria não encontrada.' };
        await prisma.bakery.update({ where: { id }, data: { active: false } });
        return {};
    }
}
