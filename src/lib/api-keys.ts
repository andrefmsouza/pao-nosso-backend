import { createHmac, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

/** bak_ keys belong to bakeries, cpk_ keys to companies (AI agents and integrations). */
export type ApiKeyKind = 'bak' | 'cpk';

export const generateApiKey = (kind: ApiKeyKind): string => `${kind}_${randomBytes(24).toString('hex')}`;

export const generateWebhookSecret = (): string => `whsec_${randomBytes(32).toString('hex')}`;

/**
 * API keys are long random strings, so a keyed HMAC is enough to store them safely
 * and still look them up by an indexed column. The pepper lives outside the database.
 */
export const hashApiKey = (rawKey: string): string =>
    createHmac('sha256', env.API_KEY_PEPPER).update(rawKey).digest('hex');

export const apiKeyPrefix = (rawKey: string): string => rawKey.slice(0, 12);
