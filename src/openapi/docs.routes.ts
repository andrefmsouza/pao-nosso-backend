import { Router, type Response } from 'express';
import { buildOpenApiSpec } from './spec.js';

/** Swagger UI from a pinned CDN version. The page runs no inline script, so the CSP stays strict. */
const SWAGGER_UI = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14';

export const docsRouter = Router();

let cached: ReturnType<typeof buildOpenApiSpec> | undefined;

docsRouter.get('/openapi.json', (_req, res) => {
    cached ??= buildOpenApiSpec();
    res.json(cached);
});

function docsCsp(res: Response) {
    res.set(
        'content-security-policy',
        `default-src 'none'; script-src 'self' ${SWAGGER_UI}/; style-src ${SWAGGER_UI}/ 'unsafe-inline'; ` +
            `img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
    );
}

docsRouter.get('/docs', (_req, res) => {
    docsCsp(res);
    res.type('html').send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
            `<title>Pão Nosso API</title><link rel="stylesheet" href="${SWAGGER_UI}/swagger-ui.css"></head>` +
            `<body><div id="swagger-ui"></div><script src="${SWAGGER_UI}/swagger-ui-bundle.js"></script>` +
            `<script src="/docs/init.js"></script></body></html>`,
    );
});

docsRouter.get('/docs/init.js', (_req, res) => {
    res.type('application/javascript').send(
        "window.ui = SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui', deepLinking: true });",
    );
});
