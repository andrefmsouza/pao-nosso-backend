import { Prisma } from '@prisma/client';
import express, { Router, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { moneySchema } from '../../lib/money.js';
import { verifyAgainstDummy, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { generateSecret, hashSecret } from '../../lib/secrets.js';
import { emailSchema } from '../../lib/validation.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import { CODE_TTL_MS } from './oauth.provider.js';

/**
 * The page a person sees when an MCP client (Claude, for example) asks to order for their company.
 * They log in, optionally set a spending cap for the agent, and approve or deny.
 */
export const consentRouter = Router();
consentRouter.use(express.urlencoded({ extended: false, limit: '10kb' }));

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

async function pendingRequest(id: unknown) {
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) return null;
    return prisma.oAuthAuthorization.findFirst({
        where: { id: parsed.data, codeHash: null, usedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, clientId: true, redirectUri: true, state: true, client: { select: { name: true } } },
    });
}

type PendingRequest = NonNullable<Awaited<ReturnType<typeof pendingRequest>>>;

/** The consent form posts here and then redirects to the client: CSP must allow that origin. */
function allowRedirectTo(res: Response, redirectUri: string) {
    res.set(
        'content-security-policy',
        `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(redirectUri).origin}; frame-ancestors 'none'; base-uri 'none'`,
    );
    res.set('cache-control', 'no-store');
}

function page(res: Response, status: number, title: string, body: string) {
    res.status(status)
        .type('html')
        .send(
            `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
                `<title>${escapeHtml(title)} · Pão Nosso</title><style>` +
                `body{font:16px/1.5 system-ui,sans-serif;background:#faf7f2;color:#2b2118;margin:0;padding:32px 16px}` +
                `main{max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;box-shadow:0 1px 4px #0002}` +
                `h1{font-size:1.3rem;margin:0 0 12px}label{display:block;margin:14px 0 4px;font-weight:600}` +
                `input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbbfae;border-radius:8px;font:inherit}` +
                `.hint{color:#6b5d4f;font-size:.9rem}.error{background:#fde8e6;color:#8a1c12;padding:10px;border-radius:8px}` +
                `.actions{display:flex;gap:12px;margin-top:22px}button{flex:1;padding:11px;border-radius:8px;border:0;font:inherit;font-weight:600;cursor:pointer}` +
                `.approve{background:#9a5b13;color:#fff}.deny{background:#efe7dc;color:#2b2118}code{word-break:break-all}` +
                `</style></head><body><main>${body}</main></body></html>`,
        );
}

function consentForm(res: Response, request: PendingRequest, error?: string) {
    const clientName = request.client.name ?? 'An MCP client';
    allowRedirectTo(res, request.redirectUri);
    page(
        res,
        error ? 400 : 200,
        'Connect an agent',
        `<h1>${escapeHtml(clientName)} wants to order for your company</h1>` +
            `<p class="hint">It will be able to see the catalog and your company's orders, place orders and cancel them. ` +
            `After you approve, you go back to <code>${escapeHtml(new URL(request.redirectUri).origin)}</code>.</p>` +
            (error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : '') +
            `<form method="post" action="/oauth/consent">` +
            `<input type="hidden" name="request" value="${request.id}">` +
            `<label for="email">E-mail</label><input id="email" name="email" type="email" autocomplete="username" required>` +
            `<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>` +
            `<label for="cap">Spending cap per order (optional)</label><input id="cap" name="maxOrderTotal" inputmode="decimal" placeholder="e.g. 300.00">` +
            `<p class="hint">Orders above the cap are refused. You can disconnect the agent at any time.</p>` +
            `<div class="actions"><button class="deny" name="decision" value="deny" formnovalidate>Deny</button>` +
            `<button class="approve" name="decision" value="approve">Approve</button></div></form>`,
    );
}

function redirectBack(res: Response, request: PendingRequest, params: Record<string, string>) {
    const url = new URL(request.redirectUri);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (request.state) url.searchParams.set('state', request.state);
    url.searchParams.set('iss', env.PUBLIC_URL.replace(/\/$/, ''));
    allowRedirectTo(res, request.redirectUri);
    res.redirect(302, url.toString());
}

const expired = (res: Response) =>
    page(res, 400, 'Link expired', '<h1>This request expired</h1><p>Go back to your agent and connect again.</p>');

consentRouter.get('/consent', async (req, res) => {
    const request = await pendingRequest(req.query.request);
    if (!request) return expired(res);
    consentForm(res, request);
});

const consentSchema = z.object({
    request: z.uuid(),
    decision: z.enum(['approve', 'deny']),
    email: z.string().optional(),
    password: z.string().max(128).optional(),
    maxOrderTotal: z.string().max(20).optional(),
});

consentRouter.post('/consent', authRateLimit, async (req, res) => {
    const form = consentSchema.safeParse(req.body);
    const request = form.success ? await pendingRequest(form.data.request) : null;
    if (!form.success || !request) return expired(res);

    if (form.data.decision === 'deny') {
        await prisma.oAuthAuthorization.update({ where: { id: request.id }, data: { usedAt: new Date() } });
        return redirectBack(res, request, { error: 'access_denied' });
    }

    const email = emailSchema.safeParse(form.data.email);
    const cap = form.data.maxOrderTotal?.trim() ? moneySchema.safeParse(form.data.maxOrderTotal) : null;
    if (cap && !cap.success) return consentForm(res, request, 'The spending cap must be an amount like 300.00.');

    const user = email.success
        ? await prisma.companyUser.findUnique({
              where: { email: email.data },
              select: {
                  id: true,
                  passwordHash: true,
                  active: true,
                  emailVerifiedAt: true,
                  company: { select: { active: true } },
              },
          })
        : null;
    const password = form.data.password ?? '';
    const valid = user?.passwordHash
        ? await verifyPassword(password, user.passwordHash)
        : await verifyAgainstDummy(password);
    if (!user || !valid || !user.active || !user.company.active) {
        return consentForm(res, request, 'Wrong e-mail or password.');
    }
    if (!user.emailVerifiedAt && env.REQUIRE_VERIFIED_EMAIL) {
        return consentForm(res, request, 'Confirm your e-mail address before connecting an agent.');
    }

    const code = generateSecret('mac');
    const approved = await prisma
        .$transaction(async (tx) => {
            const grant = await tx.oAuthGrant.create({
                data: {
                    clientId: request.clientId,
                    userId: user.id,
                    maxOrderTotal: cap?.success ? new Prisma.Decimal(cap.data) : null,
                },
                select: { id: true },
            });
            // Claim the request: a form submitted twice issues one code only
            const { count } = await tx.oAuthAuthorization.updateMany({
                where: { id: request.id, codeHash: null, usedAt: null },
                data: { codeHash: hashSecret(code), grantId: grant.id, expiresAt: new Date(Date.now() + CODE_TTL_MS) },
            });
            if (count === 0) throw new Error('Authorization request already answered');
            return true;
        })
        .catch(() => false);
    if (!approved) return expired(res);

    redirectBack(res, request, { code });
});
