import { Router } from 'express';
import { parseId } from '../../lib/validation.js';
import { bakeryActor, requireBakery } from '../../middleware/auth.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import {
    createProduct,
    createProductSchema,
    deactivateProduct,
    updateProduct,
    updateProductSchema,
} from '../products/products.service.js';
import { rejectOrderSchema, respondToOrder } from '../orders/orders.service.js';
import {
    bakeryOrdersSchema,
    deactivateBakery,
    getBakery,
    getProfile,
    listBakeries,
    listBakeriesSchema,
    listBakeryOrders,
    listOwnProducts,
    ownProductsSchema,
    listWebhookDeliveries,
    registerBakery,
    registerBakerySchema,
    retryWebhookDelivery,
    rotateApiKey,
    rotateWebhookSecret,
    updateBakerySchema,
    updateProfile,
    webhookDeliveriesSchema,
} from './bakeries.service.js';

export const bakeriesRouter = Router();

bakeriesRouter.post('/', authRateLimit, async (req, res) => {
    const result = await registerBakery(registerBakerySchema.parse(req.body));
    res.status(201).location(`/v1/bakeries/${result.bakery.id}`).json({ data: result });
});

bakeriesRouter.get('/', async (req, res) => {
    res.json(await listBakeries(listBakeriesSchema.parse(req.query)));
});

// Routes for the authenticated bakery. Mounted before /:id so "me" is not read as an id.
const me = Router();
me.use(requireBakery);

me.get('/', async (_req, res) => {
    res.json({ data: await getProfile(bakeryActor(res).bakeryId) });
});

me.patch('/', async (req, res) => {
    res.json({ data: await updateProfile(bakeryActor(res).bakeryId, updateBakerySchema.parse(req.body)) });
});

me.delete('/', async (_req, res) => {
    await deactivateBakery(bakeryActor(res).bakeryId);
    res.status(204).end();
});

me.post('/api-key', async (_req, res) => {
    res.json({ data: await rotateApiKey(bakeryActor(res).bakeryId) });
});

me.post('/webhook-secret', async (_req, res) => {
    res.json({ data: await rotateWebhookSecret(bakeryActor(res).bakeryId) });
});

me.get('/orders', async (req, res) => {
    res.json(await listBakeryOrders(bakeryActor(res).bakeryId, bakeryOrdersSchema.parse(req.query)));
});

me.post('/orders/:orderId/accept', async (req, res) => {
    await respondToOrder(bakeryActor(res).bakeryId, parseId(req.params.orderId, 'Order'), { status: 'accepted' });
    res.status(204).end();
});

me.post('/orders/:orderId/reject', async (req, res) => {
    const { reason } = rejectOrderSchema.parse(req.body);
    await respondToOrder(bakeryActor(res).bakeryId, parseId(req.params.orderId, 'Order'), {
        status: 'rejected',
        reason,
    });
    res.status(204).end();
});

me.get('/products', async (req, res) => {
    res.json(await listOwnProducts(bakeryActor(res).bakeryId, ownProductsSchema.parse(req.query)));
});

me.get('/webhook-deliveries', async (req, res) => {
    res.json(await listWebhookDeliveries(bakeryActor(res).bakeryId, webhookDeliveriesSchema.parse(req.query)));
});

me.post('/webhook-deliveries/:deliveryId/retry', async (req, res) => {
    const deliveryId = parseId(req.params.deliveryId, 'Webhook delivery');
    res.json({ data: await retryWebhookDelivery(bakeryActor(res).bakeryId, deliveryId) });
});

me.post('/products', async (req, res) => {
    const product = await createProduct(bakeryActor(res).bakeryId, createProductSchema.parse(req.body));
    res.status(201).location(`/v1/products/${product.id}`).json({ data: product });
});

me.patch('/products/:productId', async (req, res) => {
    const productId = parseId(req.params.productId, 'Product');
    res.json({ data: await updateProduct(bakeryActor(res).bakeryId, productId, updateProductSchema.parse(req.body)) });
});

me.delete('/products/:productId', async (req, res) => {
    await deactivateProduct(bakeryActor(res).bakeryId, parseId(req.params.productId, 'Product'));
    res.status(204).end();
});

bakeriesRouter.use('/me', me);

bakeriesRouter.get('/:id', async (req, res) => {
    res.json({ data: await getBakery(parseId(req.params.id, 'Bakery')) });
});
