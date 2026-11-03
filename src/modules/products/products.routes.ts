import { Router } from 'express';
import { parseId } from '../../lib/validation.js';
import {
    compareProducts,
    compareProductsSchema,
    getProduct,
    listProducts,
    listProductsSchema,
} from './products.service.js';

export const productsRouter = Router();

productsRouter.get('/', async (req, res) => {
    res.json(await listProducts(listProductsSchema.parse(req.query)));
});

// GET /v1/products/compare?name=pão de queijo
productsRouter.get('/compare', async (req, res) => {
    res.json({ data: await compareProducts(compareProductsSchema.parse(req.query)) });
});

productsRouter.get('/:id', async (req, res) => {
    res.json({ data: await getProduct(parseId(req.params.id, 'Product')) });
});
