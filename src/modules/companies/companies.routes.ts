import { Router } from 'express';
import { forbidden } from '../../lib/errors.js';
import { companyActor, requireUser } from '../../middleware/auth.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import { getMe, login, loginSchema, registerCompany, registerCompanySchema } from './companies.service.js';

export const companiesRouter = Router();

companiesRouter.post('/companies', authRateLimit, async (req, res) => {
    const result = await registerCompany(registerCompanySchema.parse(req.body));
    res.status(201).json({ data: result });
});

companiesRouter.post('/auth/login', authRateLimit, async (req, res) => {
    res.json({ data: await login(loginSchema.parse(req.body)) });
});

companiesRouter.get('/me', requireUser(), async (_req, res) => {
    const actor = companyActor(res);
    if (actor.kind !== 'user') throw forbidden();
    res.json({ data: await getMe(actor) });
});
