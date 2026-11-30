import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { conflict, notFound, unprocessable } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { emailSchema } from '../../lib/validation.js';
import { assertVerifiedEmail, type CompanyUserActor } from '../../middleware/auth.js';
import { revokeAllSessions } from '../auth/sessions.js';
import { issueUserToken } from '../auth/user-tokens.js';
import { emails, queueEmail } from '../emails/emails.service.js';

const roleSchema = z.enum(['admin', 'member']);

export const inviteUserSchema = z.object({
    name: z.string().trim().min(2).max(120),
    email: emailSchema,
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
    passwordHash: true,
    createdAt: true,
} satisfies Prisma.CompanyUserSelect;

type UserRow = Prisma.CompanyUserGetPayload<{ select: typeof userSelect }>;

/** "invited" until the person accepts the invitation and chooses a password. */
const toUser = ({ passwordHash, ...user }: UserRow) => ({
    ...user,
    status: !user.active ? ('inactive' as const) : passwordHash ? ('active' as const) : ('invited' as const),
    createdAt: user.createdAt.toISOString(),
});

/** Admins who can actually log in. An invitation nobody accepted does not keep the company running. */
const workingAdmins = (companyId: string): Prisma.CompanyUserWhereInput => ({
    companyId,
    role: 'admin',
    active: true,
    passwordHash: { not: null },
});

export async function listUsers(actor: CompanyUserActor) {
    const users = await prisma.companyUser.findMany({
        where: { companyId: actor.companyId },
        select: userSelect,
        orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return users.map(toUser);
}

/** Creates the user without a password and e-mails them a link to choose one (valid for 7 days). */
export async function inviteUser(actor: CompanyUserActor, input: z.infer<typeof inviteUserSchema>) {
    assertVerifiedEmail(actor);
    const existing = await prisma.companyUser.findUnique({ where: { email: input.email }, select: { id: true } });
    if (existing) throw conflict('user_exists', 'A user with this e-mail already exists.');

    const user = await prisma.$transaction(async (tx) => {
        const created = await tx.companyUser.create({
            data: { companyId: actor.companyId, name: input.name, email: input.email, role: input.role },
            select: { ...userSelect, company: { select: { name: true } } },
        });
        const token = await issueUserToken(tx, created.id, 'invitation');
        await queueEmail(tx, emails.invitation(created.email, created.name, created.company.name, token));
        return created;
    });
    const { company: _company, ...row } = user;
    return toUser(row);
}

/** Sends a new invitation link. The previous one stops working. */
export async function resendInvitation(actor: CompanyUserActor, id: string): Promise<void> {
    assertVerifiedEmail(actor);
    await prisma.$transaction(async (tx) => {
        const user = await tx.companyUser.findFirst({
            where: { id, companyId: actor.companyId },
            select: {
                id: true,
                name: true,
                email: true,
                active: true,
                passwordHash: true,
                company: { select: { name: true } },
            },
        });
        if (!user) throw notFound('User');
        if (!user.active || user.passwordHash) {
            throw conflict('not_invited', 'This user is not waiting for an invitation.');
        }
        const token = await issueUserToken(tx, user.id, 'invitation');
        await queueEmail(tx, emails.invitation(user.email, user.name, user.company.name, token));
    });
}

/**
 * Changes name, role or access. A company always keeps at least one admin who can log in, so an
 * admin cannot lock everyone out by demoting or deactivating the last one (themselves included).
 * Deactivation ends every session of the user; role changes apply on their next request.
 */
export async function updateUser(actor: CompanyUserActor, id: string, input: z.infer<typeof updateUserSchema>) {
    const user = await prisma.$transaction(async (tx) => {
        // Serializes changes within a company, so two admins cannot demote each other at once
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${actor.companyId}::uuid FOR UPDATE`;

        const current = await tx.companyUser.findFirst({
            where: { id, companyId: actor.companyId },
            select: { role: true, active: true, passwordHash: true },
        });
        if (!current) throw notFound('User');

        const isWorkingAdmin = current.role === 'admin' && current.active && current.passwordHash !== null;
        if (isWorkingAdmin && (input.role === 'member' || input.active === false)) {
            const admins = await tx.companyUser.count({ where: workingAdmins(actor.companyId) });
            if (admins <= 1) {
                throw unprocessable('last_admin', 'The company needs at least one active admin.');
            }
        }

        if (input.active === false && current.active) await revokeAllSessions(tx, id);
        return tx.companyUser.update({ where: { id }, data: input, select: userSelect });
    });
    return toUser(user);
}
