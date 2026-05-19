import { Router } from 'express';
import { Auth } from '../middlewares/auth';
import ExpressAdapter from '../adapter/ExpressAdapter';
import { errorHandler } from '../middlewares/errorHandler';
import ProductsController from '../controllers/Products';

// Montado em /v1/bakeries/:bakeryId/products
const router = Router({ mergeParams: true });

// Autenticada (api_key) — padaria cria produto no próprio catálogo
router.post('/', Auth.bakery, ExpressAdapter.create(ProductsController.create), errorHandler);

// Autenticada (api_key) — padaria atualiza produto
router.put('/:id', Auth.bakery, ExpressAdapter.create(ProductsController.update), errorHandler);

// Autenticada (api_key) — padaria desativa produto
router.delete('/:id', Auth.bakery, ExpressAdapter.create(ProductsController.remove), errorHandler);

export default router;
