import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';

/** For login and sign-up: slows down credential stuffing and mass sign-ups. */
export const authRateLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => !env.RATE_LIMIT_ENABLED,
    handler: (_req, _res, next) =>
        next(new AppError(429, 'rate_limited', 'Too many attempts. Try again in a few minutes.')),
});
