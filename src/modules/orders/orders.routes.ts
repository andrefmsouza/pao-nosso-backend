import { Router } from 'express';
import { parseId } from '../../lib/validation.js';
import { companyActor, requireCompanyActor } from '../../middleware/auth.js';
import {
    cancelOrder,
    getOrder,
    getTodaysOrders,
    listOrders,
    listOrdersSchema,
    orderingRules,
    parseIdempotencyKey,
    placeOrder,
    placeOrderSchema,
} from './orders.service.js';

export const ordersRouter = Router();
ordersRouter.use(requireCompanyActor);

ordersRouter.post('/', async (req, res) => {
    const { order, replayed } = await placeOrder(companyActor(res), placeOrderSchema.parse(req.body), {
        idempotencyKey: parseIdempotencyKey(req.get('idempotency-key')),
        via: 'api',
    });
    if (replayed) res.set('idempotent-replayed', 'true');
    res.status(replayed ? 200 : 201)
        .location(`/v1/orders/${order.id}`)
        .json({ data: order });
});

ordersRouter.get('/', async (req, res) => {
    res.json(await listOrders(companyActor(res), listOrdersSchema.parse(req.query)));
});

ordersRouter.get('/rules', (_req, res) => {
    res.json({ data: orderingRules(companyActor(res)) });
});

ordersRouter.get('/today', async (_req, res) => {
    res.json({ data: await getTodaysOrders(companyActor(res)) });
});

ordersRouter.get('/:id', async (req, res) => {
    res.json({ data: await getOrder(companyActor(res), parseId(req.params.id, 'Order')) });
});

ordersRouter.post('/:id/cancel', async (req, res) => {
    res.json({ data: await cancelOrder(companyActor(res), parseId(req.params.id, 'Order')) });
});
