import { createHmac, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Random credentials with a readable prefix: "rt_" refresh tokens, "ev_" e-mail verification,
 * "inv_" invitations, "pwr_" password resets, "mat_"/"mrt_" MCP OAuth tokens.
 * 32 random bytes (256 bits), so guessing is not an option.
 */
export const generateSecret = (prefix: string): string => `${prefix}_${randomBytes(32).toString('base64url')}`;

/**
 * Secrets are long and random, so a keyed HMAC is enough to store them: a database leak alone does not
 * reveal them, and the column can still be looked up by an index. The pepper lives outside the database.
 */
export const hashSecret = (raw: string): string => createHmac('sha256', env.API_KEY_PEPPER).update(raw).digest('hex');
