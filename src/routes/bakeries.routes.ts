import { Router } from 'express';
import { Auth } from '../middlewares/auth';
import ExpressAdapter from '../adapter/ExpressAdapter';
import { errorHandler } from '../middlewares/errorHandler';
import BakeriesController from '../controllers/Bakeries';

const router = Router();

// Pública — padaria se auto-cadastra e recebe api_key
router.post('/register', ExpressAdapter.create(BakeriesController.register), errorHandler);

// Pública — listagem de padarias ativas
router.get('/', ExpressAdapter.create(BakeriesController.list), errorHandler);

// Pública — detalhes de uma padaria
router.get('/:id', ExpressAdapter.create(BakeriesController.read), errorHandler);

// Autenticada (api_key) — padaria atualiza o próprio perfil
router.put('/:id', Auth.bakery, ExpressAdapter.create(BakeriesController.update), errorHandler);

// Admin — desativa padaria
router.delete('/:id', Auth.admin, ExpressAdapter.create(BakeriesController.remove), errorHandler);

export default router;
