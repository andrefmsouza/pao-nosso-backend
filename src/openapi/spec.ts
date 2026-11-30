import { z } from 'zod';
import { env } from '../config/env.js';
import { adminBakeriesSchema, adminLoginSchema, reviewSchema } from '../modules/admin/admin.service.js';
import { createApiKeySchema } from '../modules/api-keys/api-keys.service.js';
import {
    acceptInvitationSchema,
    changePasswordSchema,
    forgotPasswordSchema,
    loginSchema,
    refreshSchema,
    resetPasswordSchema,
    verifyEmailSchema,
} from '../modules/auth/auth.service.js';
import {
    bakeryOrdersSchema,
    listBakeriesSchema,
    ownProductsSchema,
    registerBakerySchema,
    updateBakerySchema,
    webhookDeliveriesSchema,
} from '../modules/bakeries/bakeries.service.js';
import { registerCompanySchema } from '../modules/companies/companies.service.js';
import { listOrdersSchema, placeOrderSchema, rejectOrderSchema } from '../modules/orders/orders.service.js';
import {
    compareProductsSchema,
    createProductSchema,
    listProductsSchema,
    updateProductSchema,
} from '../modules/products/products.service.js';
import { inviteUserSchema, updateUserSchema } from '../modules/users/users.service.js';
import * as responses from './schemas.js';

type JsonSchema = Record<string, unknown>;
type Auth = 'user' | 'companyKey' | 'bakeryKey' | 'admin';

interface Operation {
    method: 'get' | 'post' | 'patch' | 'delete';
    path: string;
    tag: string;
    summary: string;
    description?: string;
    auth?: Auth[];
    query?: z.ZodType;
    body?: z.ZodType;
    headers?: Array<{ name: string; description: string }>;
    /** Status code and response: a component name, a list of one, a page of a list, or no body */
    response: [number, string | { list: string } | { page: string } | { inline: JsonSchema } | null];
    errors?: number[];
}

/** `format: uuid` says it all: drop the long regex Zod adds next to it */
function dropUuidPatterns(node: unknown): void {
    if (Array.isArray(node)) return node.forEach(dropUuidPatterns);
    if (node === null || typeof node !== 'object') return;
    const record = node as JsonSchema;
    if (record.format === 'uuid') delete record.pattern;
    Object.values(record).forEach(dropUuidPatterns);
}

function toJsonSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
    const { $schema: _ignored, ...json } = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as JsonSchema;
    dropUuidPatterns(json);
    return json;
}

const componentRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const RESPONSE_SCHEMAS: Record<string, z.ZodType> = {
    Problem: responses.problemSchema,
    PageMeta: responses.pageMetaSchema,
    Session: responses.sessionSchema,
    Me: responses.meSchema,
    User: responses.userSchema,
    ApiKey: responses.apiKeySchema,
    Product: responses.productSchema,
    Bakery: responses.bakerySchema,
    BakeryProfile: responses.bakeryProfileSchema,
    AdminBakery: responses.adminBakerySchema,
    Order: responses.orderSchema,
    OrderSummary: responses.orderSummarySchema,
    OrderingRules: responses.orderingRulesSchema,
    BakeryOrder: responses.bakeryOrderSchema,
    WebhookDelivery: responses.webhookDeliverySchema,
    ConnectedApp: responses.connectedAppSchema,
    OrderPlacedEvent: responses.orderPlacedEventSchema,
    OrderCancelledEvent: responses.orderCancelledEventSchema,
};

const COMPANY = ['user', 'companyKey'] as Auth[];

const OPERATIONS: Operation[] = [
    // Accounts
    {
        method: 'post',
        path: '/v1/companies',
        tag: 'Accounts',
        summary: 'Sign up a company and its admin',
        description:
            'Logs the admin in and sends a verification e-mail. Until it is confirmed the admin cannot order, invite people or create API keys.',
        body: registerCompanySchema,
        response: [201, { inline: { type: 'object', properties: { data: componentRef('Session') } } }],
        errors: [400, 409, 429],
    },
    {
        method: 'post',
        path: '/v1/auth/login',
        tag: 'Accounts',
        summary: 'Log in',
        body: loginSchema,
        response: [200, 'Session'],
        errors: [400, 401, 429],
    },
    {
        method: 'post',
        path: '/v1/auth/refresh',
        tag: 'Accounts',
        summary: 'Get a new access token',
        description: 'Refresh tokens rotate: each one works once. Reusing a rotated token ends the whole login.',
        body: refreshSchema,
        response: [200, 'Session'],
        errors: [400, 401, 429],
    },
    {
        method: 'post',
        path: '/v1/auth/logout',
        tag: 'Accounts',
        summary: 'Sign out everywhere',
        auth: ['user'],
        response: [204, null],
        errors: [401],
    },
    {
        method: 'post',
        path: '/v1/auth/verify-email',
        tag: 'Accounts',
        summary: 'Confirm an e-mail address',
        body: verifyEmailSchema,
        response: [204, null],
        errors: [400, 429],
    },
    {
        method: 'post',
        path: '/v1/auth/forgot-password',
        tag: 'Accounts',
        summary: 'Ask for a password reset link',
        description: 'Always answers 202, so it cannot be used to find out who has an account.',
        body: forgotPasswordSchema,
        response: [202, null],
        errors: [400, 429],
    },
    {
        method: 'post',
        path: '/v1/auth/reset-password',
        tag: 'Accounts',
        summary: 'Set a new password with a reset link',
        body: resetPasswordSchema,
        response: [204, null],
        errors: [400, 429],
    },
    {
        method: 'post',
        path: '/v1/auth/accept-invitation',
        tag: 'Accounts',
        summary: 'Accept an invitation and choose a password',
        body: acceptInvitationSchema,
        response: [200, 'Session'],
        errors: [400, 429],
    },
    {
        method: 'get',
        path: '/v1/me',
        tag: 'Accounts',
        summary: 'Current user and company',
        auth: ['user'],
        response: [200, 'Me'],
        errors: [401],
    },
    {
        method: 'post',
        path: '/v1/me/password',
        tag: 'Accounts',
        summary: 'Change password',
        description: 'Needs the current password. Ends every session and returns a new one.',
        auth: ['user'],
        body: changePasswordSchema,
        response: [200, 'Session'],
        errors: [400, 401, 429],
    },
    {
        method: 'post',
        path: '/v1/me/verification-email',
        tag: 'Accounts',
        summary: 'Send the verification e-mail again',
        auth: ['user'],
        response: [202, null],
        errors: [401, 409],
    },
    {
        method: 'get',
        path: '/v1/me/connected-apps',
        tag: 'Accounts',
        summary: 'Agents connected through OAuth',
        auth: ['user'],
        response: [200, { list: 'ConnectedApp' }],
        errors: [401],
    },
    {
        method: 'delete',
        path: '/v1/me/connected-apps/{id}',
        tag: 'Accounts',
        summary: 'Disconnect an agent',
        auth: ['user'],
        response: [204, null],
        errors: [401, 404],
    },

    // Team and keys
    {
        method: 'get',
        path: '/v1/users',
        tag: 'Team',
        summary: 'List the team',
        auth: ['user'],
        response: [200, { list: 'User' }],
        errors: [401, 403],
    },
    {
        method: 'post',
        path: '/v1/users',
        tag: 'Team',
        summary: 'Invite someone',
        description: 'Creates the user without a password and e-mails an invitation valid for 7 days.',
        auth: ['user'],
        body: inviteUserSchema,
        response: [201, 'User'],
        errors: [400, 401, 403, 409],
    },
    {
        method: 'patch',
        path: '/v1/users/{id}',
        tag: 'Team',
        summary: 'Change name, role or access',
        description: 'The company always keeps one active admin.',
        auth: ['user'],
        body: updateUserSchema,
        response: [200, 'User'],
        errors: [400, 401, 403, 404, 422],
    },
    {
        method: 'post',
        path: '/v1/users/{id}/invitation',
        tag: 'Team',
        summary: 'Send the invitation again',
        auth: ['user'],
        response: [202, null],
        errors: [401, 403, 404, 409],
    },
    {
        method: 'post',
        path: '/v1/api-keys',
        tag: 'Team',
        summary: 'Create an API key for an agent or integration',
        description: 'Needs the password. The key is shown only in this response.',
        auth: ['user'],
        body: createApiKeySchema,
        response: [201, 'ApiKey'],
        errors: [400, 401, 403, 409, 429],
    },
    {
        method: 'get',
        path: '/v1/api-keys',
        tag: 'Team',
        summary: 'List active API keys',
        auth: ['user'],
        response: [200, { list: 'ApiKey' }],
        errors: [401, 403],
    },
    {
        method: 'delete',
        path: '/v1/api-keys/{id}',
        tag: 'Team',
        summary: 'Revoke an API key',
        auth: ['user'],
        response: [204, null],
        errors: [401, 403, 404],
    },

    // Catalog
    {
        method: 'get',
        path: '/v1/products',
        tag: 'Catalog',
        summary: 'Search the catalog',
        description: 'Search ignores accents and case.',
        query: listProductsSchema,
        response: [200, { page: 'Product' }],
        errors: [400],
    },
    {
        method: 'get',
        path: '/v1/products/compare',
        tag: 'Catalog',
        summary: 'Compare a product across bakeries, cheapest first',
        query: compareProductsSchema,
        response: [200, { list: 'Product' }],
        errors: [400],
    },
    {
        method: 'get',
        path: '/v1/products/{id}',
        tag: 'Catalog',
        summary: 'Get a product',
        response: [200, 'Product'],
        errors: [404],
    },
    {
        method: 'get',
        path: '/v1/bakeries',
        tag: 'Catalog',
        summary: 'List approved bakeries',
        query: listBakeriesSchema,
        response: [200, { page: 'Bakery' }],
        errors: [400],
    },
    {
        method: 'get',
        path: '/v1/bakeries/{id}',
        tag: 'Catalog',
        summary: 'Get a bakery',
        response: [200, 'Bakery'],
        errors: [404],
    },

    // Orders
    {
        method: 'post',
        path: '/v1/orders',
        tag: 'Orders',
        summary: 'Place an order',
        description:
            'Items can come from several bakeries; each one receives its part as a signed webhook and accepts or rejects it.',
        auth: COMPANY,
        body: placeOrderSchema,
        headers: [
            {
                name: 'Idempotency-Key',
                description:
                    'Retrying with the same key returns the original order (200 and Idempotent-Replayed: true)',
            },
        ],
        response: [201, 'Order'],
        errors: [400, 401, 403, 422],
    },
    {
        method: 'get',
        path: '/v1/orders',
        tag: 'Orders',
        summary: 'Order history',
        auth: COMPANY,
        query: listOrdersSchema,
        response: [200, { page: 'OrderSummary' }],
        errors: [400, 401],
    },
    {
        method: 'get',
        path: '/v1/orders/rules',
        tag: 'Orders',
        summary: 'Cutoff, valid delivery dates and spending cap',
        auth: COMPANY,
        response: [200, 'OrderingRules'],
        errors: [401],
    },
    {
        method: 'get',
        path: '/v1/orders/today',
        tag: 'Orders',
        summary: 'Orders for delivery today',
        auth: COMPANY,
        response: [200, { list: 'Order' }],
        errors: [401],
    },
    {
        method: 'get',
        path: '/v1/orders/{id}',
        tag: 'Orders',
        summary: 'Order details',
        auth: COMPANY,
        response: [200, 'Order'],
        errors: [401, 404],
    },
    {
        method: 'post',
        path: '/v1/orders/{id}/cancel',
        tag: 'Orders',
        summary: 'Cancel before the cutoff',
        auth: COMPANY,
        response: [200, 'Order'],
        errors: [401, 404, 422],
    },

    // Bakeries
    {
        method: 'post',
        path: '/v1/bakeries',
        tag: 'Bakeries',
        summary: 'Register a bakery',
        description:
            'Returns the API key and webhook secret once. The bakery stays pending, invisible to companies, until a platform admin approves it.',
        body: registerBakerySchema,
        response: [
            201,
            {
                inline: {
                    type: 'object',
                    properties: {
                        data: {
                            type: 'object',
                            properties: {
                                bakery: componentRef('BakeryProfile'),
                                apiKey: { type: 'string' },
                                webhookSecret: { type: 'string' },
                            },
                        },
                    },
                },
            },
        ],
        errors: [400, 409, 422, 429],
    },
    {
        method: 'get',
        path: '/v1/bakeries/me',
        tag: 'Bakeries',
        summary: 'Profile and approval status',
        auth: ['bakeryKey'],
        response: [200, 'BakeryProfile'],
        errors: [401],
    },
    {
        method: 'patch',
        path: '/v1/bakeries/me',
        tag: 'Bakeries',
        summary: 'Update profile or webhook URL',
        auth: ['bakeryKey'],
        body: updateBakerySchema,
        response: [200, 'BakeryProfile'],
        errors: [400, 401, 409, 422],
    },
    {
        method: 'delete',
        path: '/v1/bakeries/me',
        tag: 'Bakeries',
        summary: 'Deactivate the bakery',
        auth: ['bakeryKey'],
        response: [204, null],
        errors: [401],
    },
    {
        method: 'post',
        path: '/v1/bakeries/me/api-key',
        tag: 'Bakeries',
        summary: 'Rotate the API key',
        auth: ['bakeryKey'],
        response: [
            200,
            {
                inline: {
                    type: 'object',
                    properties: { data: { type: 'object', properties: { apiKey: { type: 'string' } } } },
                },
            },
        ],
        errors: [401],
    },
    {
        method: 'post',
        path: '/v1/bakeries/me/webhook-secret',
        tag: 'Bakeries',
        summary: 'Rotate the webhook secret',
        auth: ['bakeryKey'],
        response: [
            200,
            {
                inline: {
                    type: 'object',
                    properties: { data: { type: 'object', properties: { webhookSecret: { type: 'string' } } } },
                },
            },
        ],
        errors: [401],
    },
    {
        method: 'get',
        path: '/v1/bakeries/me/orders',
        tag: 'Bakeries',
        summary: "Orders with this bakery's items",
        auth: ['bakeryKey'],
        query: bakeryOrdersSchema,
        response: [200, { page: 'BakeryOrder' }],
        errors: [400, 401],
    },
    {
        method: 'post',
        path: '/v1/bakeries/me/orders/{orderId}/accept',
        tag: 'Bakeries',
        summary: 'Accept your part of an order',
        auth: ['bakeryKey'],
        response: [204, null],
        errors: [401, 404, 409],
    },
    {
        method: 'post',
        path: '/v1/bakeries/me/orders/{orderId}/reject',
        tag: 'Bakeries',
        summary: 'Reject your part of an order',
        description: 'Only until the cutoff. The company is told by e-mail and can order elsewhere.',
        auth: ['bakeryKey'],
        body: rejectOrderSchema,
        response: [204, null],
        errors: [400, 401, 404, 409, 422],
    },
    {
        method: 'get',
        path: '/v1/bakeries/me/products',
        tag: 'Bakeries',
        summary: 'Your catalog, including unpublished products',
        auth: ['bakeryKey'],
        query: ownProductsSchema,
        response: [200, { page: 'Product' }],
        errors: [400, 401],
    },
    {
        method: 'post',
        path: '/v1/bakeries/me/products',
        tag: 'Bakeries',
        summary: 'Add a product',
        auth: ['bakeryKey'],
        body: createProductSchema,
        response: [201, 'Product'],
        errors: [400, 401],
    },
    {
        method: 'patch',
        path: '/v1/bakeries/me/products/{productId}',
        tag: 'Bakeries',
        summary: 'Update a product',
        auth: ['bakeryKey'],
        body: updateProductSchema,
        response: [200, 'Product'],
        errors: [400, 401, 404],
    },
    {
        method: 'delete',
        path: '/v1/bakeries/me/products/{productId}',
        tag: 'Bakeries',
        summary: 'Remove a product',
        auth: ['bakeryKey'],
        response: [204, null],
        errors: [401, 404],
    },
    {
        method: 'get',
        path: '/v1/bakeries/me/webhook-deliveries',
        tag: 'Bakeries',
        summary: 'Webhook delivery history',
        auth: ['bakeryKey'],
        query: webhookDeliveriesSchema,
        response: [200, { page: 'WebhookDelivery' }],
        errors: [400, 401],
    },
    {
        method: 'post',
        path: '/v1/bakeries/me/webhook-deliveries/{deliveryId}/retry',
        tag: 'Bakeries',
        summary: 'Send a failed webhook again',
        auth: ['bakeryKey'],
        response: [200, 'WebhookDelivery'],
        errors: [401, 404, 409],
    },

    // Platform
    {
        method: 'post',
        path: '/v1/admin/auth/login',
        tag: 'Platform',
        summary: 'Log in as a platform admin',
        body: adminLoginSchema,
        response: [
            200,
            {
                inline: {
                    type: 'object',
                    properties: {
                        data: {
                            type: 'object',
                            properties: {
                                accessToken: { type: 'string' },
                                tokenType: { type: 'string' },
                                expiresIn: { type: 'integer' },
                            },
                        },
                    },
                },
            },
        ],
        errors: [400, 401, 429],
    },
    {
        method: 'post',
        path: '/v1/admin/auth/logout',
        tag: 'Platform',
        summary: 'Sign out',
        auth: ['admin'],
        response: [204, null],
        errors: [401],
    },
    {
        method: 'get',
        path: '/v1/admin/bakeries',
        tag: 'Platform',
        summary: 'Bakeries to review, oldest first',
        auth: ['admin'],
        query: adminBakeriesSchema,
        response: [200, { page: 'AdminBakery' }],
        errors: [400, 401],
    },
    {
        method: 'post',
        path: '/v1/admin/bakeries/{id}/approve',
        tag: 'Platform',
        summary: 'Approve a bakery',
        auth: ['admin'],
        response: [200, 'AdminBakery'],
        errors: [401, 404, 409],
    },
    {
        method: 'post',
        path: '/v1/admin/bakeries/{id}/reject',
        tag: 'Platform',
        summary: 'Reject a bakery',
        auth: ['admin'],
        body: reviewSchema,
        response: [200, 'AdminBakery'],
        errors: [400, 401, 404, 409],
    },
    {
        method: 'post',
        path: '/v1/admin/bakeries/{id}/suspend',
        tag: 'Platform',
        summary: 'Suspend a bakery',
        auth: ['admin'],
        body: reviewSchema,
        response: [200, 'AdminBakery'],
        errors: [400, 401, 404, 409],
    },
];

const SECURITY: Record<Auth, string> = {
    user: 'companyUser',
    companyKey: 'companyApiKey',
    bakeryKey: 'bakeryApiKey',
    admin: 'platformAdmin',
};

const ERROR_DESCRIPTIONS: Record<number, string> = {
    400: 'Invalid input',
    401: 'Missing or invalid credentials',
    403: 'Not allowed',
    404: 'Not found',
    409: 'Conflict with the current state',
    422: 'Business rule violated',
    429: 'Too many requests',
};

function responseContent(response: Operation['response'][1]) {
    if (response === null) return undefined;
    let schema: JsonSchema;
    if (typeof response === 'string') schema = { type: 'object', properties: { data: componentRef(response) } };
    else if ('list' in response)
        schema = { type: 'object', properties: { data: { type: 'array', items: componentRef(response.list) } } };
    else if ('page' in response)
        schema = {
            type: 'object',
            properties: { data: { type: 'array', items: componentRef(response.page) }, meta: componentRef('PageMeta') },
        };
    else schema = response.inline;
    return { 'application/json': { schema } };
}

function queryParameters(schema: z.ZodType) {
    const json = toJsonSchema(schema, 'input') as { properties?: Record<string, JsonSchema>; required?: string[] };
    return Object.entries(json.properties ?? {}).map(([name, property]) => ({
        name,
        in: 'query',
        required: json.required?.includes(name) ?? false,
        schema: property,
    }));
}

const operationId = (operation: Operation) =>
    `${operation.method}_${operation.path
        .replace(/^\/v1\//, '')
        .replace(/[{}]/g, '')
        .replace(/[/-]/g, '_')}`;

function buildOperation(operation: Operation) {
    const pathParameters = [...operation.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string', format: 'uuid' },
    }));
    const headers = (operation.headers ?? []).map((header) => ({
        name: header.name,
        in: 'header',
        required: false,
        description: header.description,
        schema: { type: 'string', maxLength: 255 },
    }));
    const [status, response] = operation.response;
    return {
        operationId: operationId(operation),
        tags: [operation.tag],
        summary: operation.summary,
        ...(operation.description && { description: operation.description }),
        security: operation.auth ? operation.auth.map((auth) => ({ [SECURITY[auth]]: [] })) : [],
        parameters: [...pathParameters, ...(operation.query ? queryParameters(operation.query) : []), ...headers],
        ...(operation.body && {
            requestBody: {
                required: true,
                content: { 'application/json': { schema: toJsonSchema(operation.body, 'input') } },
            },
        }),
        responses: {
            [status]: { description: status === 204 ? 'No content' : 'Success', content: responseContent(response) },
            ...Object.fromEntries(
                (operation.errors ?? []).map((code) => [
                    code,
                    {
                        description: ERROR_DESCRIPTIONS[code] ?? 'Error',
                        content: { 'application/problem+json': { schema: componentRef('Problem') } },
                    },
                ]),
            ),
        },
    };
}

/** OpenAPI 3.1 document. Request schemas are the same Zod schemas the API validates with. */
export function buildOpenApiSpec() {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const operation of OPERATIONS) {
        const openApiPath = operation.path;
        paths[openApiPath] = { ...paths[openApiPath], [operation.method]: buildOperation(operation) };
    }
    return {
        openapi: '3.1.0',
        info: {
            title: 'Pão Nosso API',
            version: '3.0.0',
            description:
                'B2B breakfast ordering. Companies order from local bakeries through this REST API or through AI agents ' +
                'over MCP (`/mcp`, with OAuth 2.1 or a company API key). Bakeries receive each order as a signed webhook. ' +
                'Errors follow RFC 9457 with a stable `code`. Money travels as strings with two decimals.',
            license: { name: 'MIT', identifier: 'MIT' },
        },
        servers: [{ url: env.PUBLIC_URL }],
        tags: ['Accounts', 'Team', 'Catalog', 'Orders', 'Bakeries', 'Platform'].map((name) => ({ name })),
        paths,
        webhooks: {
            'order.placed': {
                post: {
                    summary: 'A company ordered products from this bakery',
                    description:
                        'Signed with `X-Pao-Nosso-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">`. At least once: use `id` to ignore duplicates.',
                    requestBody: { content: { 'application/json': { schema: componentRef('OrderPlacedEvent') } } },
                    responses: { '2xx': { description: 'Received. Anything else is retried with backoff.' } },
                },
            },
            'order.cancelled': {
                post: {
                    summary: 'The company cancelled an order this bakery had received',
                    requestBody: { content: { 'application/json': { schema: componentRef('OrderCancelledEvent') } } },
                    responses: { '2xx': { description: 'Received' } },
                },
            },
        },
        components: {
            securitySchemes: {
                companyUser: {
                    type: 'http',
                    scheme: 'bearer',
                    bearerFormat: 'JWT',
                    description: 'Access token from /v1/auth/login',
                },
                companyApiKey: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'X-API-Key',
                    description: 'Company key (cpk_…) for agents and integrations',
                },
                bakeryApiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key', description: 'Bakery key (bak_…)' },
                platformAdmin: {
                    type: 'http',
                    scheme: 'bearer',
                    bearerFormat: 'JWT',
                    description: 'Token from /v1/admin/auth/login',
                },
            },
            schemas: Object.fromEntries(
                Object.entries(RESPONSE_SCHEMAS).map(([name, schema]) => [name, toJsonSchema(schema, 'output')]),
            ),
        },
    };
}

export const DOCUMENTED_OPERATIONS = OPERATIONS.map(({ method, path }) => ({ method, path }));
