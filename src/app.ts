import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { mcpRouter } from './mcp/mcp.routes.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { apiKeysRouter } from './modules/api-keys/api-keys.routes.js';
import { bakeriesRouter } from './modules/bakeries/bakeries.routes.js';
import { companiesRouter } from './modules/companies/companies.routes.js';
import { ordersRouter } from './modules/orders/orders.routes.js';
import { productsRouter } from './modules/products/products.routes.js';

export function createApp() {
    const app = express();
    app.set('trust proxy', env.TRUST_PROXY);

    app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));
    app.use(helmet());
    if (env.CORS_ORIGINS.length > 0) {
        app.use(cors({ origin: env.CORS_ORIGINS, exposedHeaders: ['Location', 'Idempotent-Replayed'] }));
    }
    app.use(express.json({ limit: '100kb' }));

    app.get('/', (_req, res) => {
        res.json({ name: 'Pão Nosso API', docs: 'https://github.com/andrefmsouza/pao-nosso-backend' });
    });
    app.get('/health', async (_req, res) => {
        await prisma.$queryRaw`SELECT 1`;
        res.json({ status: 'ok' });
    });

    app.use('/v1/bakeries', bakeriesRouter);
    app.use('/v1/products', productsRouter);
    app.use('/v1/api-keys', apiKeysRouter);
    app.use('/v1/orders', ordersRouter);
    app.use('/v1', companiesRouter);
    app.use('/mcp', mcpRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
}
