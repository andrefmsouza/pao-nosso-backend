import dotenv from 'dotenv';
dotenv.config();

import express, { Request, Response } from 'express';
import path from 'path';
import cors from 'cors';

import { SQSQueue } from './queues/sqs';
import { errorHandler } from './middlewares/errorHandler';
import routes from './routes/routes';

const server = express();

try {
    server.use(cors());
    server.use(express.urlencoded({ extended: true }));
    server.use(express.json());
    server.use(express.static(path.join(__dirname, '../public')));

    server.use('/v1/', routes);

    server.get('/', (_req: Request, res: Response) => {
        res.status(200).json({ status: true, service: 'Pão Nosso API' });
    });

    // Cron — processa fila principal de jobs (webhooks, emails)
    server.get('/cron-jobs', async (req: Request, res: Response) => {
        const { token } = req.query;
        if (token !== process.env.CRON_SECRET) {
            return void res.status(401).json({ status: false, error: 'Unauthorized' });
        }
        try {
            await SQSQueue.receiveMessages();
            res.status(200).json({ status: true });
        } catch (err) {
            res.status(500).json({ status: false, error: err });
        }
    });

    // Cron — move mensagens da contingência de volta para a fila principal
    server.get('/cron-jobs-contingency', async (req: Request, res: Response) => {
        const { token } = req.query;
        if (token !== process.env.CRON_SECRET) {
            return void res.status(401).json({ status: false, error: 'Unauthorized' });
        }
        try {
            await SQSQueue.moveContingencyMessagesToQueue();
            res.status(200).json({ status: true });
        } catch (err) {
            res.status(500).json({ status: false, error: err });
        }
    });

    server.use((_req: Request, res: Response) => {
        res.status(404).json({ status: false, error: 'Endpoint não encontrado.' });
    });

    server.use(errorHandler);

    server.listen(process.env.PORT, () =>
        console.log(`Pão Nosso API rodando na porta ${process.env.PORT}`)
    );
} catch (err) {
    console.error('Erro fatal ao iniciar o servidor:', err);
    process.exit(1);
}

export { server };
