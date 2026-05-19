import { Router } from 'express';
import { Auth } from '../middlewares/auth';
import ExpressAdapter from '../adapter/ExpressAdapter';
import { errorHandler } from '../middlewares/errorHandler';
import CompaniesController from '../controllers/Companies';
import CompanyApiKeysController from '../controllers/CompanyApiKeys';

const router = Router();

// Pública — empresa se auto-cadastra
router.post('/register', ExpressAdapter.create(CompaniesController.register), errorHandler);

// Pública — login retorna JWT
router.post('/login', ExpressAdapter.create(CompaniesController.login), errorHandler);

// Autenticada — dados do usuário logado
router.get('/me', Auth.private, ExpressAdapter.create(CompaniesController.me), errorHandler);

// API Keys da empresa (admin)
router.post('/:companyId/api-keys', Auth.admin, ExpressAdapter.create(CompanyApiKeysController.create), errorHandler);
router.get('/:companyId/api-keys', Auth.admin, ExpressAdapter.create(CompanyApiKeysController.list), errorHandler);
router.delete('/:companyId/api-keys/:id', Auth.admin, ExpressAdapter.create(CompanyApiKeysController.revoke), errorHandler);

export default router;
