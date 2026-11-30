import { Router } from 'express';
import { userActor, requireUser } from '../../middleware/auth.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import {
    changePassword,
    changePasswordSchema,
    getMe,
    login,
    loginSchema,
    logout,
    registerCompany,
    registerCompanySchema,
} from './companies.service.js';

export const companiesRouter = Router();

companiesRouter.post('/companies', authRateLimit, async (req, res) => {
    const result = await registerCompany(registerCompanySchema.parse(req.body));
    res.status(201).json({ data: result });
});

companiesRouter.post('/auth/login', authRateLimit, async (req, res) => {
    res.json({ data: await login(loginSchema.parse(req.body)) });
});

companiesRouter.post('/auth/logout', requireUser(), async (_req, res) => {
    await logout(userActor(res));
    res.status(204).end();
});

companiesRouter.get('/me', requireUser(), async (_req, res) => {
    res.json({ data: await getMe(userActor(res)) });
});

companiesRouter.post('/me/password', authRateLimit, requireUser(), async (req, res) => {
    res.json({ data: await changePassword(userActor(res), changePasswordSchema.parse(req.body)) });
});
