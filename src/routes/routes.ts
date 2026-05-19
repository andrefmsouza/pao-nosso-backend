import { Router } from 'express';
import bakeriesRoutes from './bakeries.routes';
import bakeryProductsRoutes from './bakeryProducts.routes';
import productsRoutes from './products.routes';
import companiesRoutes from './companies.routes';
import ordersRoutes from './orders.routes';

const router = Router();

router.use('/bakeries', bakeriesRoutes);
router.use('/bakeries/:bakeryId/products', bakeryProductsRoutes);
router.use('/products', productsRoutes);
router.use('/companies', companiesRoutes);
router.use('/orders', ordersRoutes);

export default router;
