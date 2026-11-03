import { Router } from 'express';
import { parseId } from '../../lib/validation.js';
import { companyActor, requireUser } from '../../middleware/auth.js';
import { createApiKey, createApiKeySchema, listApiKeys, revokeApiKey } from './api-keys.service.js';

// Keys always belong to the caller's company: there is no company id in the URL to tamper with.
export const apiKeysRouter = Router();
apiKeysRouter.use(requireUser({ role: 'admin' }));

apiKeysRouter.post('/', async (req, res) => {
    const key = await createApiKey(companyActor(res).companyId, createApiKeySchema.parse(req.body));
    res.status(201).json({ data: key });
});

apiKeysRouter.get('/', async (_req, res) => {
    res.json({ data: await listApiKeys(companyActor(res).companyId) });
});

apiKeysRouter.delete('/:id', async (req, res) => {
    await revokeApiKey(companyActor(res).companyId, parseId(req.params.id, 'API key'));
    res.status(204).end();
});
