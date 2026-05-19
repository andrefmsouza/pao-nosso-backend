import { Router } from 'express';
import { Auth } from '../middlewares/auth';
import ExpressAdapter from '../adapter/ExpressAdapter';
import { errorHandler } from '../middlewares/errorHandler';
import ProductsController from '../controllers/Products';

const router = Router();

// Pública — lista todos os produtos (com filtros: bakeryId, search, unit)
router.get('/', ExpressAdapter.create(ProductsController.list), errorHandler);

// Pública — compara produto por nome em todas as padarias, ordenado por preço
// GET /v1/products/compare?name=pão+de+queijo
router.get('/compare', ExpressAdapter.create(ProductsController.compare), errorHandler);

// Pública — detalhes de um produto
router.get('/:id', ExpressAdapter.create(ProductsController.read), errorHandler);

export default router;
