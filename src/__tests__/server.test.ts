import request from 'supertest';
import { createApp } from './helpers/app';

const app = createApp();

describe('GET /', () => {
    it('deve retornar 200 com health check', async () => {
        const res = await request(app).get('/');
        expect(res.status).toBe(200);
        expect(res.body.status).toBe(true);
    });

    it('deve retornar 404 para rota inexistente', async () => {
        const res = await request(app).get('/v1/rota-inexistente');
        expect(res.status).toBe(404);
        expect(res.body.status).toBe(false);
    });
});
