import axios from 'axios';
import Discord from '../../../config/discord';
import { prisma } from '../../../config/prisma';
import { generateHmacSignature } from '../../../utils/hmac';

// Backoff exponencial: tentativa 1→imediato, 2→1min, 3→5min, depois falha
const BACKOFF_MINUTES = [0, 1, 5];
const MAX_ATTEMPTS = 3;

export default {
    key: 'DispatchWebhook',

    async handle({ data }: { data: any }) {
        const { orderId, bakeryId } = data;

        const dispatch = await prisma.bakeryDispatch.findFirst({
            where: { orderId, bakeryId, status: { not: 'delivered' } },
            include: { bakery: { select: { name: true, webhookUrl: true, webhookSecret: true } } },
        });

        if (!dispatch) {
            console.log(`DispatchWebhook: dispatch não encontrado ou já entregue (orderId=${orderId}, bakeryId=${bakeryId})`);
            return { status: 'success' };
        }

        if (!dispatch.bakery.webhookUrl) {
            console.warn(`DispatchWebhook: padaria ${bakeryId} sem webhook_url configurada.`);
            await prisma.bakeryDispatch.update({
                where: { id: dispatch.id },
                data: { status: 'failed', lastAttemptAt: new Date(), lastResponseBody: 'webhook_url não configurada' },
            });
            return { status: 'success' };
        }

        const currentAttempts = dispatch.attempts + 1;
        const payload = dispatch.webhookPayload as any;
        const payloadStr = JSON.stringify(payload);
        const signature = generateHmacSignature(payloadStr, dispatch.bakery.webhookSecret);

        let responseStatus: number | null = null;
        let responseBody: string | null = null;
        let success = false;

        try {
            const response = await axios.post(dispatch.bakery.webhookUrl, payload, {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Pao-Nosso-Signature': `sha256=${signature}`,
                },
                timeout: 10000,
            });

            responseStatus = response.status;
            responseBody = JSON.stringify(response.data).slice(0, 500);
            success = response.status >= 200 && response.status < 300;
        } catch (err: any) {
            responseStatus = err?.response?.status ?? null;
            responseBody = err?.message ?? 'Timeout ou erro de rede';
        }

        if (success) {
            await prisma.bakeryDispatch.update({
                where: { id: dispatch.id },
                data: {
                    status: 'delivered',
                    attempts: currentAttempts,
                    lastAttemptAt: new Date(),
                    lastResponseStatus: responseStatus,
                    lastResponseBody: responseBody,
                },
            });

            // Atualiza status do pedido: se todos os dispatches foram entregues → confirmed
            await DispatchWebhook.updateOrderStatus(orderId);

            console.log(`DispatchWebhook: entregue com sucesso (orderId=${orderId}, bakeryId=${bakeryId})`);
            return { status: 'success' };
        }

        // Falhou — verifica se ainda há tentativas
        if (currentAttempts >= MAX_ATTEMPTS) {
            await prisma.bakeryDispatch.update({
                where: { id: dispatch.id },
                data: {
                    status: 'failed',
                    attempts: currentAttempts,
                    lastAttemptAt: new Date(),
                    lastResponseStatus: responseStatus,
                    lastResponseBody: responseBody,
                },
            });

            await DispatchWebhook.updateOrderStatus(orderId);

            const discord = new Discord(process.env.DISCORD_CHANNEL_JOBS as string);
            await discord.sendMessage(
                `❌ DispatchWebhook — falhou após ${MAX_ATTEMPTS} tentativas\n` +
                `Pedido: ${orderId} | Padaria: ${dispatch.bakery.name}\n` +
                `Último status HTTP: ${responseStatus} | ${responseBody}`
            );

            return { status: 'success' };
        }

        // Ainda há tentativas — agenda a próxima via nextAttemptAt e re-enfileira
        const nextMinutes = BACKOFF_MINUTES[currentAttempts] ?? 30;
        const nextAttemptAt = new Date(Date.now() + nextMinutes * 60 * 1000);

        await prisma.bakeryDispatch.update({
            where: { id: dispatch.id },
            data: {
                attempts: currentAttempts,
                lastAttemptAt: new Date(),
                nextAttemptAt,
                lastResponseStatus: responseStatus,
                lastResponseBody: responseBody,
            },
        });

        console.warn(`DispatchWebhook: tentativa ${currentAttempts}/${MAX_ATTEMPTS} falhou. Próxima em ${nextMinutes}min.`);
        return { status: 'error', error: responseBody };
    },
};

const DispatchWebhook = {
    async updateOrderStatus(orderId: string) {
        const dispatches = await prisma.bakeryDispatch.findMany({
            where: { orderId },
            select: { status: true },
        });

        const allDelivered = dispatches.every((d) => d.status === 'delivered');
        const allFailed = dispatches.every((d) => d.status === 'failed');
        const hasFailed = dispatches.some((d) => d.status === 'failed');
        const hasDelivered = dispatches.some((d) => d.status === 'delivered');

        let orderStatus: string;
        if (allDelivered) orderStatus = 'confirmed';
        else if (allFailed) orderStatus = 'failed';
        else if (hasFailed && hasDelivered) orderStatus = 'partial';
        else return;

        await prisma.order.update({
            where: { id: orderId },
            data: { status: orderStatus as any },
        });
    },
};
