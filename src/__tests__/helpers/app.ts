import express from 'express';
import cors from 'cors';
import { errorHandler } from '../../middlewares/errorHandler';
import routes from '../../routes/routes';

export function createApp() {
    const app = express();
    app.use(cors());
    app.use(express.urlencoded({ extended: true }));
    app.use(express.json());
    app.use('/v1/', routes);
    app.get('/', (_req, res) => res.status(200).json({ status: true, service: 'Pão Nosso API' }));
    app.use((_req, res) => res.status(404).json({ status: false, error: 'Endpoint não encontrado.' }));
    app.use(errorHandler);
    return app;
}
