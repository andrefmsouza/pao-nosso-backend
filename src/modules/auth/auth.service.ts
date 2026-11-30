import { z } from 'zod';
import { badRequest, conflict, unauthorized } from '../../lib/errors.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { emailSchema, newPasswordSchema } from '../../lib/validation.js';
import type { CompanyUserActor } from '../../middleware/auth.js';
import { emails, queueEmail } from '../emails/emails.service.js';
import { refreshSession, revokeAllSessions, startSession } from './sessions.js';
import { consumeUserToken, issueUserToken } from './user-tokens.js';

const tokenSchema = z.string().min(10).max(200);

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
export const refreshSchema = z.object({ refreshToken: tokenSchema });
export const changePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: newPasswordSchema,
});
export const verifyEmailSchema = z.object({ token: tokenSchema });
export const forgotPasswordSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({ token: tokenSchema, password: newPasswordSchema });
export const acceptInvitationSchema = z.object({ token: tokenSchema, password: newPasswordSchema });

export async function login({ email, password }: z.infer<typeof loginSchema>) {
    const user = await prisma.companyUser.findUnique({
        where: { email },
        select: {
            id: true,
            companyId: true,
            passwordHash: true,
            tokenVersion: true,
            active: true,
            company: { select: { active: true } },
        },
    });
    // Same work and the same answer whether the e-mail exists, has no password yet (invited) or is wrong
    const valid = user?.passwordHash
        ? await verifyPassword(password, user.passwordHash)
        : await verifyAgainstDummy(password);
    if (!user || !valid || !user.active || !user.company.active) throw unauthorized('Wrong e-mail or password.');

    return startSession(prisma, user);
}

export const refresh = ({ refreshToken }: z.infer<typeof refreshSchema>) => refreshSession(refreshToken);

/** Signs the user out everywhere: access and refresh tokens stop working. */
export async function logout(actor: CompanyUserActor): Promise<void> {
    await prisma.$transaction((tx) => revokeAllSessions(tx, actor.userId));
}

export async function getMe(actor: CompanyUserActor) {
    const user = await prisma.companyUser.findUniqueOrThrow({
        where: { id: actor.userId },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
            emailVerifiedAt: true,
            company: { select: { id: true, name: true, cnpj: true } },
        },
    });
    const { emailVerifiedAt, ...rest } = user;
    return { ...rest, emailVerified: emailVerifiedAt !== null };
}

/** Requires the current password. Every session ends; the response is a fresh one. */
export async function changePassword(actor: CompanyUserActor, input: z.infer<typeof changePasswordSchema>) {
    await confirmPassword(actor, input.currentPassword, 'The current password is wrong.');
    if (input.currentPassword === input.newPassword) {
        throw badRequest('same_password', 'The new password must be different from the current one.');
    }
    const passwordHash = await hashPassword(input.newPassword);

    return prisma.$transaction(async (tx) => {
        const user = await tx.companyUser.update({
            where: { id: actor.userId },
            data: { passwordHash },
            select: { id: true, companyId: true, name: true, email: true },
        });
        const { tokenVersion } = await revokeAllSessions(tx, user.id);
        await queueEmail(tx, emails.passwordChanged(user.email, user.name));
        return startSession(tx, { ...user, tokenVersion });
    });
}

/** Re-authentication for sensitive actions, such as creating an API key. */
export async function confirmPassword(
    actor: CompanyUserActor,
    password: string,
    message = 'The password is wrong.',
): Promise<void> {
    const user = await prisma.companyUser.findUniqueOrThrow({
        where: { id: actor.userId },
        select: { passwordHash: true },
    });
    if (!user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
        throw badRequest('wrong_password', message);
    }
}

export async function verifyEmail({ token }: z.infer<typeof verifyEmailSchema>): Promise<void> {
    await prisma.$transaction(async (tx) => {
        const userId = await consumeUserToken(tx, token, 'verify_email');
        await tx.companyUser.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    });
}

export async function resendVerification(actor: CompanyUserActor): Promise<void> {
    if (actor.emailVerified) throw conflict('email_already_verified', 'Your e-mail is already verified.');
    await prisma.$transaction(async (tx) => {
        const user = await tx.companyUser.findUniqueOrThrow({
            where: { id: actor.userId },
            select: { name: true, email: true },
        });
        const token = await issueUserToken(tx, actor.userId, 'verify_email');
        await queueEmail(tx, emails.verifyEmail(user.email, user.name, token));
    });
}

/**
 * Always succeeds, whether the e-mail exists or not, so it cannot be used to find accounts.
 * Invited users who never set a password get nothing: they should use their invitation.
 */
export async function forgotPassword({ email }: z.infer<typeof forgotPasswordSchema>): Promise<void> {
    const user = await prisma.companyUser.findUnique({
        where: { email },
        select: {
            id: true,
            name: true,
            email: true,
            active: true,
            passwordHash: true,
            company: { select: { active: true } },
        },
    });
    if (!user || !user.active || !user.company.active || !user.passwordHash) return;

    await prisma.$transaction(async (tx) => {
        const token = await issueUserToken(tx, user.id, 'password_reset');
        await queueEmail(tx, emails.passwordReset(user.email, user.name, token));
    });
}

/** Sets a new password and ends every session. Opening the e-mail also proves the address. */
export async function resetPassword({ token, password }: z.infer<typeof resetPasswordSchema>): Promise<void> {
    const passwordHash = await hashPassword(password);
    await prisma.$transaction(async (tx) => {
        const userId = await consumeUserToken(tx, token, 'password_reset');
        const user = await tx.companyUser.update({
            where: { id: userId },
            data: { passwordHash, emailVerifiedAt: new Date() },
            select: { name: true, email: true, emailVerifiedAt: true },
        });
        await revokeAllSessions(tx, userId);
        await queueEmail(tx, emails.passwordChanged(user.email, user.name));
    });
}

/** The invited person chooses a password and is logged in. Their e-mail counts as verified. */
export async function acceptInvitation({ token, password }: z.infer<typeof acceptInvitationSchema>) {
    const passwordHash = await hashPassword(password);
    return prisma.$transaction(async (tx) => {
        const userId = await consumeUserToken(tx, token, 'invitation');
        const user = await tx.companyUser.findUniqueOrThrow({
            where: { id: userId },
            select: { active: true, passwordHash: true },
        });
        if (!user.active || user.passwordHash) {
            throw badRequest('invalid_token', 'This link is invalid or has expired. Ask for a new one.');
        }
        const updated = await tx.companyUser.update({
            where: { id: userId },
            data: { passwordHash, emailVerifiedAt: new Date() },
            select: { id: true, companyId: true, tokenVersion: true },
        });
        return startSession(tx, updated);
    });
}
