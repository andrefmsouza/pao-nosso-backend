import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { conflict, notFound, unprocessable } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import type { CompanyUserActor } from '../../middleware/auth.js';
import { emailSchema, newPasswordSchema } from '../companies/companies.service.js';

const roleSchema = z.enum(['admin', 'member']);

export const createUserSchema = z.object({
    name: z.string().trim().min(2).max(120),
    email: emailSchema,
    /** Initial password, shared with the person out of band. They should change it at the first login. */
    password: newPasswordSchema,
    role: roleSchema.default('member'),
});

export const updateUserSchema = z
    .object({ name: z.string().trim().min(2).max(120), role: roleSchema, active: z.boolean() })
    .partial()
    .refine((input) => Object.keys(input).length > 0, 'Send at least one field to update.');

const userSelect = {
    id: true,
    name: true,
    email: true,
    role: true,
    active: true,
    createdAt: true,
} satisfies Prisma.CompanyUserSelect;

type UserRow = Prisma.CompanyUserGetPayload<{ select: typeof userSelect }>;

const toUser = (user: UserRow) => ({ ...user, createdAt: user.createdAt.toISOString() });

export async function listUsers(actor: CompanyUserActor) {
    const users = await prisma.companyUser.findMany({
        where: { companyId: actor.companyId },
        select: userSelect,
        orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return users.map(toUser);
}

export async function createUser(actor: CompanyUserActor, input: z.infer<typeof createUserSchema>) {
    const existing = await prisma.companyUser.findUnique({ where: { email: input.email }, select: { id: true } });
    if (existing) throw conflict('user_exists', 'A user with this e-mail already exists.');

    const user = await prisma.companyUser.create({
        data: {
            companyId: actor.companyId,
            name: input.name,
            email: input.email,
            role: input.role,
            passwordHash: await hashPassword(input.password),
        },
        select: userSelect,
    });
    return toUser(user);
}

/**
 * Changes name, role or access. A company always keeps at least one active admin, so an admin
 * cannot lock everyone out by demoting or deactivating the last one (themselves included).
 * Deactivation and role changes take effect on the user's next request.
 */
export async function updateUser(actor: CompanyUserActor, id: string, input: z.infer<typeof updateUserSchema>) {
    const user = await prisma.$transaction(async (tx) => {
        // Serializes changes within a company, so two admins cannot demote each other at once
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${actor.companyId}::uuid FOR UPDATE`;

        const current = await tx.companyUser.findFirst({
            where: { id, companyId: actor.companyId },
            select: { role: true, active: true },
        });
        if (!current) throw notFound('User');

        const losesAdmin =
            current.role === 'admin' && current.active && (input.role === 'member' || input.active === false);
        if (losesAdmin) {
            const admins = await tx.companyUser.count({
                where: { companyId: actor.companyId, role: 'admin', active: true },
            });
            if (admins <= 1) {
                throw unprocessable('last_admin', 'The company needs at least one active admin.');
            }
        }

        return tx.companyUser.update({
            where: { id },
            data: {
                ...input,
                // Deactivation also signs the user out of any session that survives reactivation
                ...(input.active === false && { tokenVersion: { increment: 1 } }),
            },
            select: userSelect,
        });
    });
    return toUser(user);
}
