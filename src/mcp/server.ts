import dotenv from 'dotenv';
dotenv.config();

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import { SQSQueue } from '../queues/sqs';

const prisma = new PrismaClient();
const server = new McpServer({ name: 'pao-nosso', version: '1.0.0' });

// ── Resolução da CompanyApiKey ────────────────────────────────────────────────
// O MCP server autentica com PAO_NOSSO_API_KEY (CompanyApiKey raw).
// O companyId é resolvido uma vez na inicialização.
let authenticatedCompanyId: string;

async function resolveApiKey(): Promise<string> {
    const rawKey = process.env.PAO_NOSSO_API_KEY;
    if (!rawKey) throw new Error('PAO_NOSSO_API_KEY não configurada.');

    const keyHash = crypto
        .createHmac('sha256', process.env.SALT_PASSWORD as string)
        .update(rawKey)
        .digest('hex');

    const apiKey = await prisma.companyApiKey.findFirst({
        where: { keyHash, active: true },
        select: { id: true, companyId: true },
    });

    if (!apiKey) throw new Error('PAO_NOSSO_API_KEY inválida ou revogada.');

    // Atualiza last_used_at
    prisma.companyApiKey.update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } }).catch(() => {});

    return apiKey.companyId;
}

// ─── CATÁLOGO — PADARIAS ─────────────────────────────────────────────────────

server.registerTool(
    'list_bakeries',
    {
        description: 'Lista todas as padarias ativas com nome e quantidade de produtos. Use para descobrir as padarias disponíveis antes de navegar pelo catálogo.',
        inputSchema: {},
    },
    async () => {
        const bakeries = await prisma.bakery.findMany({
            where: { active: true },
            select: {
                id: true,
                name: true,
                _count: { select: { products: { where: { active: true } } } },
            },
            orderBy: { name: 'asc' },
        });

        const data = bakeries.map((b) => ({
            bakery_id: b.id,
            name: b.name,
            product_count: b._count.products,
        }));

        return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
    }
);

// ─── CATÁLOGO — PRODUTOS ──────────────────────────────────────────────────────

server.registerTool(
    'list_products',
    {
        description: 'Lista produtos de uma ou de todas as padarias. Suporta filtro por nome (search) e unidade (un/kg/slice). Retorna id, nome, padaria, preço e unidade.',
        inputSchema: {
            bakery_id: z.string().uuid().optional().describe('Filtrar por padaria específica'),
            search: z.string().optional().describe('Busca parcial por nome do produto'),
            unit: z.enum(['un', 'kg', 'slice']).optional().describe('Filtrar por unidade'),
        },
    },
    async ({ bakery_id, search, unit }) => {
        const where: any = { active: true };
        if (bakery_id) where.bakeryId = bakery_id;
        if (search) where.name = { contains: search, mode: 'insensitive' };
        if (unit) where.unit = unit;

        const products = await prisma.product.findMany({
            where,
            select: {
                id: true,
                name: true,
                price: true,
                unit: true,
                description: true,
                bakery: { select: { id: true, name: true } },
            },
            orderBy: { name: 'asc' },
            take: 100,
        });

        const data = products.map((p) => ({
            product_id: p.id,
            name: p.name,
            bakery_id: p.bakery.id,
            bakery_name: p.bakery.name,
            price: Number(p.price),
            unit: p.unit,
            description: p.description,
        }));

        return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
    }
);

// ─── CATÁLOGO — COMPARAÇÃO DE PREÇOS ─────────────────────────────────────────

server.registerTool(
    'compare_product',
    {
        description: 'Encontra produtos com nome similar em todas as padarias e retorna ordenados por preço crescente. Ideal para encontrar o menor preço antes de fazer um pedido. Exemplo: compare_product({ product_name: "pão de queijo" })',
        inputSchema: {
            product_name: z.string().min(2).describe('Nome (ou parte do nome) do produto a comparar'),
        },
    },
    async ({ product_name }) => {
        const products = await prisma.product.findMany({
            where: {
                active: true,
                name: { contains: product_name, mode: 'insensitive' },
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

        if (products.length === 0) {
            return {
                content: [{
                    type: 'text' as const,
                    text: `Nenhum produto encontrado com o nome "${product_name}".`,
                }],
            };
        }

        const data = products.map((p, i) => ({
            rank: i + 1,
            product_id: p.id,
            product_name: p.name,
            bakery_id: p.bakery.id,
            bakery_name: p.bakery.name,
            price: Number(p.price),
            unit: p.unit,
        }));

        return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
    }
);

// ─── PEDIDOS — LEITURA ────────────────────────────────────────────────────────

server.registerTool(
    'get_order',
    {
        description: 'Retorna detalhes completos de um pedido incluindo itens e status de entrega por padaria.',
        inputSchema: {
            order_id: z.string().uuid().describe('UUID do pedido'),
        },
    },
    async ({ order_id }) => {
        const order = await prisma.order.findFirst({
            where: { id: order_id, companyId: authenticatedCompanyId, active: true },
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
                        quantity: true,
                        unitPrice: true,
                        product: { select: { id: true, name: true, unit: true } },
                        bakery: { select: { id: true, name: true } },
                    },
                },
                dispatches: {
                    select: {
                        bakeryId: true,
                        status: true,
                        attempts: true,
                        lastAttemptAt: true,
                        nextAttemptAt: true,
                    },
                },
            },
        });

        if (!order) {
            return { content: [{ type: 'text' as const, text: 'Pedido não encontrado.' }] };
        }

        return { content: [{ type: 'text' as const, text: JSON.stringify(order, null, 2) }] };
    }
);

server.registerTool(
    'list_orders',
    {
        description: 'Lista o histórico de pedidos da empresa com filtros opcionais por status e período.',
        inputSchema: {
            date_from: z.string().optional().describe('Data inicial no formato YYYY-MM-DD'),
            date_to: z.string().optional().describe('Data final no formato YYYY-MM-DD'),
            status: z.enum(['pending', 'confirmed', 'partial', 'failed', 'cancelled']).optional(),
        },
    },
    async ({ date_from, date_to, status }) => {
        const where: any = { companyId: authenticatedCompanyId, active: true };
        if (status) where.status = status;
        if (date_from || date_to) {
            where.orderDate = {};
            if (date_from) where.orderDate.gte = new Date(date_from);
            if (date_to) where.orderDate.lte = new Date(date_to);
        }

        const orders = await prisma.order.findMany({
            where,
            select: {
                id: true,
                status: true,
                orderDate: true,
                total: true,
                placedVia: true,
                createdAt: true,
                _count: { select: { items: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 50,
        });

        return { content: [{ type: 'text' as const, text: JSON.stringify(orders, null, 2) }] };
    }
);

server.registerTool(
    'get_today_order',
    {
        description: 'Retorna o pedido de hoje da empresa, ou null se nenhum pedido foi feito. Use antes de place_order para evitar duplicatas.',
        inputSchema: {},
    },
    async () => {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const order = await prisma.order.findFirst({
            where: {
                companyId: authenticatedCompanyId,
                active: true,
                orderDate: { gte: today, lt: tomorrow },
            },
            select: { id: true, status: true, orderDate: true, total: true, placedVia: true },
        });

        const text = order
            ? JSON.stringify(order, null, 2)
            : 'Nenhum pedido registrado para hoje.';

        return { content: [{ type: 'text' as const, text }] };
    }
);

// ─── PEDIDOS — ESCRITA ────────────────────────────────────────────────────────

server.registerTool(
    'place_order',
    {
        description: 'Realiza um pedido de café da manhã. Valida o horário de corte antes de enviar. Retorna o pedido criado com id e status.',
        inputSchema: {
            delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data de entrega no formato YYYY-MM-DD'),
            items: z.array(
                z.object({
                    product_id: z.string().uuid().describe('UUID do produto'),
                    quantity: z.number().int().positive().describe('Quantidade'),
                })
            ).min(1).describe('Itens do pedido'),
        },
    },
    async ({ delivery_date, items }) => {
        try {
            // Reutiliza o model Orders com placed_via=mcp
            const { Orders } = await import('../models/Orders');

            const order = await Orders.place({
                deliveryDate: delivery_date,
                items: items.map((i) => ({ productId: i.product_id, quantity: i.quantity })),
                userData: { companyId: authenticatedCompanyId, placedVia: 'mcp' },
            });

            const text = `Pedido criado com sucesso!\n${JSON.stringify(order, null, 2)}`;
            return { content: [{ type: 'text' as const, text }] };
        } catch (err: any) {
            return { content: [{ type: 'text' as const, text: `Erro ao criar pedido: ${err.message ?? err}` }] };
        }
    }
);

server.registerTool(
    'cancel_order',
    {
        description: 'Cancela um pedido pendente. Só é permitido antes do horário de corte diário.',
        inputSchema: {
            order_id: z.string().uuid().describe('UUID do pedido a cancelar'),
        },
    },
    async ({ order_id }) => {
        try {
            const { Orders } = await import('../models/Orders');
            await Orders.cancel({ id: order_id, userData: { companyId: authenticatedCompanyId } });
            return { content: [{ type: 'text' as const, text: `Pedido ${order_id} cancelado com sucesso.` }] };
        } catch (err: any) {
            return { content: [{ type: 'text' as const, text: `Erro ao cancelar: ${err.message ?? err}` }] };
        }
    }
);

// ─── Inicialização ────────────────────────────────────────────────────────────

async function main() {
    authenticatedCompanyId = await resolveApiKey();
    console.error(`MCP Pão Nosso iniciado | empresa: ${authenticatedCompanyId}`);

    const transport = new StdioServerTransport();
    await server.connect(transport);
}

main().catch((err) => {
    console.error('Erro fatal no MCP server:', err);
    process.exit(1);
});
