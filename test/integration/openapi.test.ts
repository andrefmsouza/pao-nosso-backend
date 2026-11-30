import { describe, expect, it } from 'vitest';
import { DOCUMENTED_OPERATIONS } from '../../src/openapi/spec.js';
import { api } from './helpers.js';

const SAMPLE_ID = '00000000-0000-4000-8000-000000000000';

describe('OpenAPI', () => {
    it('serves the spec and the docs page', async () => {
        const spec = await api().get('/openapi.json').expect(200);
        expect(spec.body.openapi).toBe('3.1.0');
        const docs = await api().get('/docs').expect(200);
        expect(docs.headers['content-security-policy']).toContain("default-src 'none'");
    });

    it('documents only routes that exist', async () => {
        for (const { method, path } of DOCUMENTED_OPERATIONS) {
            const url = path.replace(/\{\w+\}/g, SAMPLE_ID);
            const response = await api()[method](url).send({});
            expect(response.body.code, `${method.toUpperCase()} ${path}`).not.toBe('route_not_found');
        }
    });
});
