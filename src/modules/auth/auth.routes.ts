import { Router } from 'express';
import { requireUser, userActor } from '../../middleware/auth.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import {
    acceptInvitation,
    acceptInvitationSchema,
    changePassword,
    changePasswordSchema,
    forgotPassword,
    forgotPasswordSchema,
    getMe,
    login,
    loginSchema,
    logout,
    refresh,
    refreshSchema,
    resendVerification,
    resetPassword,
    resetPasswordSchema,
    verifyEmail,
    verifyEmailSchema,
} from './auth.service.js';

/** Login, sessions and the logged-in user's own account. */
export const authRouter = Router();

authRouter.post('/auth/login', authRateLimit, async (req, res) => {
    res.json({ data: await login(loginSchema.parse(req.body)) });
});

authRouter.post('/auth/refresh', authRateLimit, async (req, res) => {
    res.json({ data: await refresh(refreshSchema.parse(req.body)) });
});

authRouter.post('/auth/logout', requireUser(), async (_req, res) => {
    await logout(userActor(res));
    res.status(204).end();
});

authRouter.post('/auth/verify-email', authRateLimit, async (req, res) => {
    await verifyEmail(verifyEmailSchema.parse(req.body));
    res.status(204).end();
});

authRouter.post('/auth/forgot-password', authRateLimit, async (req, res) => {
    await forgotPassword(forgotPasswordSchema.parse(req.body));
    // Same answer whether the account exists or not
    res.status(202).json({ data: { message: 'If the e-mail belongs to an account, a reset link is on its way.' } });
});

authRouter.post('/auth/reset-password', authRateLimit, async (req, res) => {
    await resetPassword(resetPasswordSchema.parse(req.body));
    res.status(204).end();
});

authRouter.post('/auth/accept-invitation', authRateLimit, async (req, res) => {
    res.json({ data: await acceptInvitation(acceptInvitationSchema.parse(req.body)) });
});

authRouter.get('/me', requireUser(), async (_req, res) => {
    res.json({ data: await getMe(userActor(res)) });
});

authRouter.post('/me/password', authRateLimit, requireUser(), async (req, res) => {
    res.json({ data: await changePassword(userActor(res), changePasswordSchema.parse(req.body)) });
});

authRouter.post('/me/verification-email', authRateLimit, requireUser(), async (_req, res) => {
    await resendVerification(userActor(res));
    res.status(202).end();
});
