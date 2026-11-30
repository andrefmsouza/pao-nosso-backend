import { z } from 'zod';

// Response shapes, for documentation only. Request schemas come straight from the services,
// so the documented input is always the validated input.

const money = z.string().describe('Amount in BRL with two decimals, e.g. "12.50"');
const isoDate = z.string().describe('Calendar date, YYYY-MM-DD, in APP_TIMEZONE');
const timestamp = z.iso.datetime();
const ref = z.object({ id: z.uuid(), name: z.string() });
const unit = z.enum(['un', 'kg', 'slice']);

export const problemSchema = z
    .object({
        type: z.string(),
        title: z.string(),
        status: z.number().int(),
        code: z.string().describe('Stable error code to branch on, e.g. "cutoff_passed"'),
        detail: z.string(),
        errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
        requestId: z.string().optional(),
    })
    .describe('RFC 9457 problem details');

export const pageMetaSchema = z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
});

export const sessionSchema = z.object({
    accessToken: z.string().describe('JWT, sent as `Authorization: Bearer <token>`'),
    tokenType: z.literal('Bearer'),
    expiresIn: z.number().int().describe('Seconds until the access token expires'),
    refreshToken: z.string().describe('Single use: each refresh returns a new one'),
    refreshTokenExpiresAt: timestamp,
});

export const meSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: z.enum(['admin', 'member']),
    emailVerified: z.boolean(),
    company: z.object({ id: z.uuid(), name: z.string(), cnpj: z.string() }),
});

export const userSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: z.enum(['admin', 'member']),
    active: z.boolean(),
    status: z.enum(['invited', 'active', 'inactive']),
    createdAt: timestamp,
});

export const apiKeySchema = z.object({
    id: z.uuid(),
    label: z.string(),
    keyPrefix: z.string(),
    maxOrderTotal: money.nullable(),
    createdAt: timestamp,
    expiresAt: timestamp.nullable(),
    lastUsedAt: timestamp.nullable(),
});

export const productSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    price: money,
    unit,
    photoUrl: z.string().nullable(),
    bakery: ref,
});

export const bakerySchema = z.object({
    id: z.uuid(),
    name: z.string(),
    productCount: z.number().int(),
    createdAt: timestamp,
});

const bakeryStatus = z.enum(['pending', 'approved', 'rejected', 'suspended']);

export const bakeryProfileSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    cnpj: z.string(),
    email: z.string(),
    webhookUrl: z.string().nullable(),
    status: bakeryStatus.describe('Only approved bakeries appear in the catalog'),
    statusReason: z.string().nullable(),
    createdAt: timestamp,
});

export const adminBakerySchema = bakeryProfileSchema.extend({
    active: z.boolean(),
    productCount: z.number().int(),
    reviewedAt: timestamp.nullable(),
});

const orderStatus = z
    .enum(['pending', 'confirmed', 'partial', 'failed', 'cancelled'])
    .describe('Delivery of the order to the bakeries: confirmed when every bakery received its webhook');

const fulfillmentStatus = z.enum(['awaiting', 'accepted', 'rejected']);

export const orderSchema = z.object({
    id: z.uuid(),
    status: orderStatus,
    deliveryDate: isoDate,
    cutoffAt: timestamp,
    placedVia: z.enum(['api', 'mcp']),
    total: money,
    items: z.array(
        z.object({
            productId: z.uuid(),
            name: z.string(),
            unit,
            quantity: z.number().int(),
            unitPrice: money,
            subtotal: money,
            bakery: ref,
        }),
    ),
    bakeries: z.array(
        z.object({
            bakery: ref,
            status: fulfillmentStatus,
            subtotal: money,
            rejectionReason: z.string().nullable(),
            respondedAt: timestamp.nullable(),
        }),
    ),
    webhooks: z.array(
        z.object({
            bakery: ref,
            event: z.enum(['order.placed', 'order.cancelled']),
            status: z.enum(['pending', 'processing', 'delivered', 'failed', 'cancelled']),
            attempts: z.number().int(),
            nextAttemptAt: timestamp.nullable(),
            deliveredAt: timestamp.nullable(),
            lastResponseStatus: z.number().int().nullable(),
        }),
    ),
    createdAt: timestamp,
    cancelledAt: timestamp.nullable(),
});

export const orderSummarySchema = z.object({
    id: z.uuid(),
    status: orderStatus,
    deliveryDate: isoDate,
    placedVia: z.enum(['api', 'mcp']),
    total: money,
    itemCount: z.number().int(),
    createdAt: timestamp,
});

export const orderingRulesSchema = z.object({
    timezone: z.string(),
    today: isoDate,
    cutoffTime: z.string(),
    cutoffRule: z.string(),
    earliestDeliveryDate: isoDate,
    latestDeliveryDate: isoDate,
    maxOrderTotal: money.nullable(),
});

export const bakeryOrderSchema = z.object({
    id: z.uuid(),
    deliveryDate: isoDate,
    cancelled: z.boolean(),
    company: ref,
    response: z.object({
        status: fulfillmentStatus,
        rejectionReason: z.string().nullable(),
        respondedAt: timestamp.nullable(),
        rejectableUntil: timestamp,
    }),
    items: z.array(
        z.object({
            productId: z.uuid(),
            name: z.string(),
            unit,
            quantity: z.number().int(),
            unitPrice: money,
            subtotal: money,
        }),
    ),
    total: money,
    webhookStatus: z.string().nullable(),
    createdAt: timestamp,
    cancelledAt: timestamp.nullable(),
});

export const webhookDeliverySchema = z.object({
    id: z.uuid(),
    orderId: z.uuid(),
    event: z.enum(['order.placed', 'order.cancelled']),
    status: z.enum(['pending', 'processing', 'delivered', 'failed', 'cancelled']),
    attempts: z.number().int(),
    nextAttemptAt: timestamp.nullable(),
    lastAttemptAt: timestamp.nullable(),
    deliveredAt: timestamp.nullable(),
    lastResponseStatus: z.number().int().nullable(),
    lastError: z.string().nullable(),
    createdAt: timestamp,
});

export const connectedAppSchema = z.object({
    id: z.uuid(),
    client: z.object({ id: z.string(), name: z.string().nullable() }),
    maxOrderTotal: money.nullable(),
    createdAt: timestamp,
    lastUsedAt: timestamp.nullable(),
});

const webhookItem = z.object({
    productId: z.uuid(),
    name: z.string(),
    unit,
    quantity: z.number().int(),
    unitPrice: money,
    subtotal: money,
});

export const orderPlacedEventSchema = z.object({
    id: z.uuid().describe('Event id, equal to X-Pao-Nosso-Delivery-Id. Use it to ignore duplicates.'),
    type: z.literal('order.placed'),
    createdAt: timestamp,
    data: z.object({
        order: z.object({
            id: z.uuid(),
            deliveryDate: isoDate,
            placedVia: z.enum(['api', 'mcp']),
            company: ref,
            items: z.array(webhookItem).describe("Only this bakery's items"),
            total: money,
        }),
    }),
});

export const orderCancelledEventSchema = z.object({
    id: z.uuid(),
    type: z.literal('order.cancelled'),
    createdAt: timestamp,
    data: z.object({
        order: z.object({ id: z.uuid(), deliveryDate: isoDate, company: ref, cancelledAt: timestamp }),
    }),
});
