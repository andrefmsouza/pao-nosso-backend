import { Router } from 'express';
import { authRateLimit } from '../../middleware/rate-limit.js';
import { registerCompany, registerCompanySchema } from './companies.service.js';

export const companiesRouter = Router();

companiesRouter.post('/', authRateLimit, async (req, res) => {
    res.status(201).json({ data: await registerCompany(registerCompanySchema.parse(req.body)) });
});
