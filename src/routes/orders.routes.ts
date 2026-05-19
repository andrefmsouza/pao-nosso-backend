import { Router } from 'express';
import { Auth } from '../middlewares/auth';
import ExpressAdapter from '../adapter/ExpressAdapter';
import { errorHandler } from '../middlewares/errorHandler';
import OrdersController from '../controllers/Orders';

const router = Router();

// Aceita JWT (usuário logado) ou CompanyApiKey (MCP server / bots)
router.post('/', Auth.privateOrApiKey, ExpressAdapter.create(OrdersController.place), errorHandler);
router.get('/', Auth.privateOrApiKey, ExpressAdapter.create(OrdersController.list), errorHandler);

// Deve vir antes de /:id para não ser capturado como parâmetro dinâmico
router.get('/today', Auth.privateOrApiKey, ExpressAdapter.create(OrdersController.getToday), errorHandler);

router.get('/:id', Auth.privateOrApiKey, ExpressAdapter.create(OrdersController.read), errorHandler);
router.delete('/:id', Auth.privateOrApiKey, ExpressAdapter.create(OrdersController.cancel), errorHandler);

export default router;
