import { prisma } from '../config/prisma';
import { SQSQueue } from '../queues/sqs';
import { placeOrderSchema, orderFilterSchema } from '../validators/orders.validator';

function buildCutoff(deliveryDate: string): Date {
    const cutoffHour = Number(process.env.ORDER_CUTOFF_HOUR ?? 9);
    const [year, month, day] = deliveryDate.split('-').map(Number);
    const cutoff = new Date(year, month - 1, day, cutoffHour, 0, 0, 0);
    return cutoff;
}

export class Orders {
    static async place(data: any): Promise<any> {
        const validated = placeOrderSchema.parse(data);
        const { userData } = data;
        const companyId: string = userData.companyId;
        const placedVia = userData.placedVia ?? 'api';

        const cutoffAt = buildCutoff(validated.deliveryDate);
        if (new Date() > cutoffAt) {
            throw { status: 400, message: `Prazo de pedido encerrado. O corte para ${validated.deliveryDate} foi às ${cutoffAt.toLocaleTimeString('pt-BR')}.` };
        }

        // Busca todos os produtos de uma vez
        const productIds = validated.items.map((i) => i.productId);
        const products = await prisma.product.findMany({
            where: { id: { in: productIds }, active: true },
            select: { id: true, bakeryId: true, price: true, name: true, bakery: { select: { id: true, name: true, webhookUrl: true, webhookSecret: true } } },
        });

        if (products.length !== productIds.length) {
            throw { status: 400, message: 'Um ou mais produtos não foram encontrados ou estão inativos.' };
        }

        const productMap = new Map(products.map((p) => [p.id, p]));

        // Calcula total e monta order items
        let total = 0;
        const itemsData = validated.items.map((item) => {
            const product = productMap.get(item.productId)!;
            const subtotal = Number(product.price) * item.quantity;
            total += subtotal;
            return {
                productId: item.productId,
                bakeryId: product.bakeryId,
                quantity: item.quantity,
                unitPrice: product.price,
            };
        });

        // Agrupa itens por padaria para criar os BakeryDispatches
        const byBakery = new Map<string, typeof itemsData>();
        for (const item of itemsData) {
            const group = byBakery.get(item.bakeryId) ?? [];
            group.push(item);
            byBakery.set(item.bakeryId, group);
        }

        const order = await prisma.$transaction(async (tx) => {
            const created = await tx.order.create({
                data: {
                    companyId,
                    orderDate: new Date(validated.deliveryDate),
                    cutoffAt,
                    placedVia: placedVia as any,
                    total,
                    items: { create: itemsData },
                },
                select: { id: true, status: true, orderDate: true, total: true, placedVia: true },
            });

            // Cria um BakeryDispatch por padaria envolvida
            const company = await tx.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
            for (const [bakeryId, items] of byBakery.entries()) {
                const bakery = productMap.get(items[0].productId)!.bakery;
                const payload = {
                    event: 'order.placed',
                    timestamp: new Date().toISOString(),
                    order_id: created.id,
                    placed_via: placedVia,
                    delivery_date: validated.deliveryDate,
                    company: { id: company!.id, name: company!.name },
                    items: items.map((i) => {
                        const p = productMap.get(i.productId)!;
                        return {
                            product_id: i.productId,
                            product_name: p.name,
                            quantity: i.quantity,
                            unit_price: Number(i.unitPrice),
                            subtotal: Number(i.unitPrice) * i.quantity,
                        };
                    }),
                    total: items.reduce((s, i) => s + Number(i.unitPrice) * i.quantity, 0),
                };

                await tx.bakeryDispatch.create({
                    data: {
                        orderId: created.id,
                        bakeryId,
                        webhookPayload: payload,
                    },
                });
            }

            return created;
        });

        // Enfileira job de dispatch para cada padaria
        for (const [bakeryId] of byBakery.entries()) {
            await SQSQueue.sendMessages(
                { key: 'DispatchWebhook', data: { orderId: order.id, bakeryId } },
                'webhook'
            );
        }

        return order;
    }

    static async list(data: any): Promise<any> {
        const { userData } = data;
        const { page, pageSize, status, dateFrom, dateTo } = orderFilterSchema.parse(data);
        const companyId: string = userData.companyId;
        const skip = (page - 1) * pageSize;

        const where: any = { companyId, active: true };
        if (status) where.status = status;
        if (dateFrom || dateTo) {
            where.orderDate = {};
            if (dateFrom) where.orderDate.gte = new Date(dateFrom);
            if (dateTo) where.orderDate.lte = new Date(dateTo);
        }

        const [items, total] = await prisma.$transaction([
            prisma.order.findMany({
                where,
                select: {
                    id: true,
                    status: true,
                    orderDate: true,
                    placedVia: true,
                    total: true,
                    createdAt: true,
                    _count: { select: { items: true, dispatches: true } },
                },
                skip,
                take: pageSize,
                orderBy: { createdAt: 'desc' },
            }),
            prisma.order.count({ where }),
        ]);

        return { data: items, page, totalPages: Math.ceil(total / pageSize), total };
    }

    static async read(data: any): Promise<any> {
        const { id, userData } = data;
        const companyId: string = userData.companyId;

        const order = await prisma.order.findFirst({
            where: { id, companyId, active: true },
            select: {
                id: true,
                status: true,
                orderDate: true,
                cutoffAt: true,
                placedVia: true,
                total: true,
                createdAt: true,
                items: {
                    select: {
                        id: true,
                        quantity: true,
                        unitPrice: true,
                        product: { select: { id: true, name: true, unit: true } },
                        bakery: { select: { id: true, name: true } },
                    },
                },
                dispatches: {
                    select: {
                        id: true,
                        bakeryId: true,
                        status: true,
                        attempts: true,
                        lastAttemptAt: true,
                        nextAttemptAt: true,
                        lastResponseStatus: true,
                    },
                },
            },
        });
        if (!order) throw { status: 404, message: 'Pedido não encontrado.' };
        return order;
    }

    static async cancel(data: any): Promise<any> {
        const { id, userData } = data;
        const companyId: string = userData.companyId;

        const order = await prisma.order.findFirst({
            where: { id, companyId, active: true },
            select: { id: true, status: true, cutoffAt: true },
        });
        if (!order) throw { status: 404, message: 'Pedido não encontrado.' };
        if (order.status !== 'pending') throw { status: 400, message: 'Apenas pedidos pendentes podem ser cancelados.' };
        if (new Date() > order.cutoffAt) throw { status: 400, message: 'Prazo de cancelamento encerrado.' };

        await prisma.order.update({ where: { id }, data: { status: 'cancelled' } });
        return {};
    }

    static async getToday(data: any): Promise<any> {
        const { userData } = data;
        const companyId: string = userData.companyId;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const order = await prisma.order.findFirst({
            where: { companyId, active: true, orderDate: { gte: today, lt: tomorrow } },
            select: { id: true, status: true, orderDate: true, total: true, placedVia: true },
        });
        return order ?? null;
    }
}
