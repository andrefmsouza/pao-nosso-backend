import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import cors from 'cors';
import express, { type RequestHandler } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { mcpRouter } from './mcp/mcp.routes.js';
import { connectedAppsRouter } from './mcp/oauth/connected-apps.routes.js';
import { consentRouter } from './mcp/oauth/consent.routes.js';
import { mcpResourceUrl, oauthProvider } from './mcp/oauth/oauth.provider.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { apiRateLimits } from './middleware/rate-limit.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { apiKeysRouter } from './modules/api-keys/api-keys.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { bakeriesRouter } from './modules/bakeries/bakeries.routes.js';
import { companiesRouter } from './modules/companies/companies.routes.js';
import { ordersRouter } from './modules/orders/orders.routes.js';
import { productsRouter } from './modules/products/products.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { docsRouter } from './openapi/docs.routes.js';

const REQUEST_ID = /^[\w-]{1,64}$/;

/** API responses carry credentials and company data: no browser or proxy may cache them. */
const noStore: RequestHandler = (_req, res, next) => {
    res.set('cache-control', 'no-store');
    next();
};

export function createApp() {
    const app = express();
    app.set('trust proxy', env.TRUST_PROXY);

    app.use(
        pinoHttp({
            logger,
            // Reuse the caller's X-Request-Id (from a gateway, say) when it looks sane; otherwise create one
            genReqId: (req, res) => {
                const incoming = req.headers['x-request-id'];
                const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
                res.setHeader('x-request-id', id);
                return id;
            },
            autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/ready' },
        }),
    );
    app.use(helmet());
    if (env.CORS_ORIGINS.length > 0) {
        app.use(
            cors({
                origin: env.CORS_ORIGINS,
                exposedHeaders: ['Location', 'Idempotent-Replayed', 'X-Request-Id', 'RateLimit', 'RateLimit-Policy'],
            }),
        );
    }
    app.use(express.json({ limit: '100kb' }));

    app.get('/', (_req, res) => {
        res.json({
            name: 'Pão Nosso API',
            docs: '/docs',
            openapi: '/openapi.json',
            source: 'https://github.com/andrefmsouza/pao-nosso-backend',
        });
    });
    // Liveness: the process is up. Readiness: it can serve traffic (the database answers).
    app.get('/health', (_req, res) => {
        res.json({ status: 'ok' });
    });
    app.get('/ready', async (req, res) => {
        try {
            await prisma.$queryRaw`SELECT 1`;
            res.json({ status: 'ok' });
        } catch (error) {
            req.log.error({ err: error }, 'Readiness check failed');
            res.status(503).json({ status: 'unavailable' });
        }
    });

    // OAuth 2.1 authorization server for MCP clients: metadata (RFC 8414, RFC 9728), dynamic client
    // registration (RFC 7591), authorization code with PKCE, refresh and revocation (RFC 7009).
    const sdkRateLimit = env.RATE_LIMIT_ENABLED ? {} : { rateLimit: false as const };
    app.use(
        mcpAuthRouter({
            provider: oauthProvider,
            issuerUrl: new URL(env.PUBLIC_URL),
            resourceServerUrl: mcpResourceUrl(),
            resourceName: 'Pão Nosso',
            scopesSupported: ['orders'],
            serviceDocumentationUrl: new URL('https://github.com/andrefmsouza/pao-nosso-backend#connect-an-agent'),
            authorizationOptions: sdkRateLimit,
            clientRegistrationOptions: sdkRateLimit,
            tokenOptions: sdkRateLimit,
            revocationOptions: sdkRateLimit,
        }),
    );
    app.use('/oauth', consentRouter);

    app.use(['/v1', '/mcp'], noStore, ...apiRateLimits());
    app.use('/v1/companies', companiesRouter);
    app.use('/v1/me/connected-apps', connectedAppsRouter);
    app.use('/v1', authRouter);
    app.use('/v1/bakeries', bakeriesRouter);
    app.use('/v1/products', productsRouter);
    app.use('/v1/api-keys', apiKeysRouter);
    app.use('/v1/users', usersRouter);
    app.use('/v1/orders', ordersRouter);
    app.use('/v1/admin', adminRouter);
    app.use('/mcp', mcpRouter);
    app.use(docsRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
}
