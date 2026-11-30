import type { BakeryStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { conflict, notFound, unauthorized } from '../../lib/errors.js';
import { verifyAgainstDummy, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { emailSchema, pageMeta, paginationSchema } from '../../lib/validation.js';
import { signAdminToken, type PlatformAdminActor } from '../../middleware/auth.js';
import { emails, queueEmail } from '../emails/emails.service.js';

export const adminLoginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });

export const adminBakeriesSchema = paginationSchema.extend({
    status: z.enum(['pending', 'approved', 'rejected', 'suspended']).optional(),
});

export const reviewSchema = z.object({ reason: z.string().trim().min(3).max(500) });

/** Platform admins get a one-hour token and no refresh token: admin sessions should be short. */
export async function adminLogin({ email, password }: z.infer<typeof adminLoginSchema>) {
    const admin = await prisma.platformAdmin.findUnique({
        where: { email },
        select: { id: true, passwordHash: true, tokenVersion: true, active: true },
    });
    const valid = admin ? await verifyPassword(password, admin.passwordHash) : await verifyAgainstDummy(password);
    if (!admin || !valid || !admin.active) throw unauthorized('Wrong e-mail or password.');
    return { accessToken: signAdminToken(admin), tokenType: 'Bearer', expiresIn: 3600 };
}

export async function adminLogout(actor: PlatformAdminActor): Promise<void> {
    await prisma.platformAdmin.update({ where: { id: actor.adminId }, data: { tokenVersion: { increment: 1 } } });
}

const bakerySelect = {
    id: true,
    name: true,
    cnpj: true,
    email: true,
    webhookUrl: true,
    status: true,
    statusReason: true,
    reviewedAt: true,
    active: true,
    createdAt: true,
    _count: { select: { products: { where: { active: true } } } },
} satisfies Prisma.BakerySelect;

type BakeryRow = Prisma.BakeryGetPayload<{ select: typeof bakerySelect }>;

const toBakery = ({ _count, ...bakery }: BakeryRow) => ({
    ...bakery,
    productCount: _count.products,
    reviewedAt: bakery.reviewedAt?.toISOString() ?? null,
    createdAt: bakery.createdAt.toISOString(),
});

/** The review queue: oldest pending bakeries first. */
export async function listBakeriesForReview({ status, ...pagination }: z.infer<typeof adminBakeriesSchema>) {
    const where: Prisma.BakeryWhereInput = status ? { status } : {};
    const [rows, total] = await prisma.$transaction([
        prisma.bakery.findMany({
            where,
            select: bakerySelect,
            orderBy: { createdAt: 'asc' },
            skip: (pagination.page - 1) * pagination.pageSize,
            take: pagination.pageSize,
        }),
        prisma.bakery.count({ where }),
    ]);
    return { data: rows.map(toBakery), meta: pageMeta(pagination, total) };
}

/** Which decisions make sense from each state */
const ALLOWED: Record<'approved' | 'rejected' | 'suspended', BakeryStatus[]> = {
    approved: ['pending', 'rejected', 'suspended'],
    rejected: ['pending'],
    suspended: ['approved'],
};

/**
 * Approves, rejects or suspends a bakery and tells it by e-mail. A suspended bakery disappears from
 * the catalog at once; orders it already received stay as they are.
 */
export async function reviewBakery(
    id: string,
    decision: { status: 'approved' } | { status: 'rejected' | 'suspended'; reason: string },
) {
    const bakery = await prisma.$transaction(async (tx) => {
        const current = await tx.bakery.findUnique({ where: { id }, select: { status: true } });
        if (!current) throw notFound('Bakery');
        if (!ALLOWED[decision.status].includes(current.status)) {
            throw conflict('invalid_transition', `A ${current.status} bakery cannot be ${decision.status}.`);
        }
        const updated = await tx.bakery.update({
            where: { id },
            data: {
                status: decision.status,
                statusReason: decision.status === 'approved' ? null : decision.reason,
                reviewedAt: new Date(),
            },
            select: bakerySelect,
        });
        await queueEmail(
            tx,
            emails.bakeryReviewed(
                updated.email,
                updated.name,
                decision.status,
                decision.status === 'approved' ? undefined : decision.reason,
            ),
        );
        return updated;
    });
    return toBakery(bakery);
}
