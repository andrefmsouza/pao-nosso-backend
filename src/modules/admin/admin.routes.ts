import { Router } from 'express';
import { parseId } from '../../lib/validation.js';
import { platformAdminActor, requirePlatformAdmin } from '../../middleware/auth.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import {
    adminBakeriesSchema,
    adminLogin,
    adminLoginSchema,
    adminLogout,
    listBakeriesForReview,
    reviewBakery,
    reviewSchema,
} from './admin.service.js';

/** Platform operations. A separate token audience keeps company tokens out. */
export const adminRouter = Router();

adminRouter.post('/auth/login', authRateLimit, async (req, res) => {
    res.json({ data: await adminLogin(adminLoginSchema.parse(req.body)) });
});

const protectedRoutes = Router();
protectedRoutes.use(requirePlatformAdmin);

protectedRoutes.post('/auth/logout', async (_req, res) => {
    await adminLogout(platformAdminActor(res));
    res.status(204).end();
});

protectedRoutes.get('/bakeries', async (req, res) => {
    res.json(await listBakeriesForReview(adminBakeriesSchema.parse(req.query)));
});

protectedRoutes.post('/bakeries/:id/approve', async (req, res) => {
    res.json({ data: await reviewBakery(parseId(req.params.id, 'Bakery'), { status: 'approved' }) });
});

protectedRoutes.post('/bakeries/:id/reject', async (req, res) => {
    const { reason } = reviewSchema.parse(req.body);
    res.json({ data: await reviewBakery(parseId(req.params.id, 'Bakery'), { status: 'rejected', reason }) });
});

protectedRoutes.post('/bakeries/:id/suspend', async (req, res) => {
    const { reason } = reviewSchema.parse(req.body);
    res.json({ data: await reviewBakery(parseId(req.params.id, 'Bakery'), { status: 'suspended', reason }) });
});

adminRouter.use(protectedRoutes);
