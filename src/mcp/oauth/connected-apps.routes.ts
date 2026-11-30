import { Router } from 'express';
import { notFound } from '../../lib/errors.js';
import { formatMoney } from '../../lib/money.js';
import { prisma } from '../../lib/prisma.js';
import { parseId } from '../../lib/validation.js';
import { requireUser, userActor } from '../../middleware/auth.js';
import { revokeGrant } from './oauth.provider.js';

/** MCP clients the logged-in user connected through OAuth. */
export const connectedAppsRouter = Router();
connectedAppsRouter.use(requireUser());

connectedAppsRouter.get('/', async (_req, res) => {
    const grants = await prisma.oAuthGrant.findMany({
        where: { userId: userActor(res).userId, revokedAt: null },
        select: {
            id: true,
            maxOrderTotal: true,
            createdAt: true,
            lastUsedAt: true,
            client: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
    });
    res.json({
        data: grants.map((grant) => ({
            id: grant.id,
            client: grant.client,
            maxOrderTotal: grant.maxOrderTotal ? formatMoney(grant.maxOrderTotal) : null,
            createdAt: grant.createdAt.toISOString(),
            lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
        })),
    });
});

/** Disconnects the agent: its tokens stop working at once. */
connectedAppsRouter.delete('/:id', async (req, res) => {
    const id = parseId(req.params.id, 'Connected app');
    const grant = await prisma.oAuthGrant.findFirst({
        where: { id, userId: userActor(res).userId, revokedAt: null },
        select: { id: true },
    });
    if (!grant) throw notFound('Connected app');
    await prisma.$transaction((tx) => revokeGrant(tx, grant.id));
    res.status(204).end();
});
