import { z } from 'zod';
import { env } from '../../config/env.js';
import { cnpjSchema } from '../../lib/cnpj.js';
import { badRequest, conflict, unauthorized } from '../../lib/errors.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { signUserToken, type CompanyUserActor } from '../../middleware/auth.js';

export const emailSchema = z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase());

export const newPasswordSchema = z.string().min(12, 'Use at least 12 characters.').max(128);

export const registerCompanySchema = z.object({
    companyName: z.string().trim().min(2).max(120),
    cnpj: cnpjSchema,
    email: emailSchema,
    name: z.string().trim().min(2).max(120),
    password: newPasswordSchema,
});

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });

export const changePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: newPasswordSchema,
});

/** Creates the company and its first user, who becomes the company admin. */
export async function registerCompany(input: z.infer<typeof registerCompanySchema>) {
    const [existingCompany, existingUser] = await Promise.all([
        prisma.company.findFirst({
            where: { OR: [{ cnpj: input.cnpj }, { email: input.email }] },
            select: { id: true },
        }),
        prisma.companyUser.findUnique({ where: { email: input.email }, select: { id: true } }),
    ]);
    if (existingCompany || existingUser)
        throw conflict('company_exists', 'A company or user with this CNPJ or e-mail already exists.');

    const passwordHash = await hashPassword(input.password);
    const created = await prisma.company.create({
        data: {
            name: input.companyName,
            cnpj: input.cnpj,
            email: input.email,
            users: { create: { name: input.name, email: input.email, passwordHash, role: 'admin' } },
        },
        select: {
            id: true,
            name: true,
            users: { select: { id: true, name: true, email: true, role: true, tokenVersion: true } },
        },
    });

    const admin = created.users[0];
    if (!admin) throw new Error('Company was created without its admin user');
    const { tokenVersion, ...user } = admin;
    return {
        token: signUserToken({ id: admin.id, companyId: created.id, role: admin.role, tokenVersion }),
        expiresIn: env.JWT_EXPIRES_IN,
        company: { id: created.id, name: created.name },
        user,
    };
}

export async function login({ email, password }: z.infer<typeof loginSchema>) {
    const user = await prisma.companyUser.findUnique({
        where: { email },
        select: {
            id: true,
            companyId: true,
            role: true,
            passwordHash: true,
            tokenVersion: true,
            active: true,
            company: { select: { active: true } },
        },
    });
    const valid = user ? await verifyPassword(password, user.passwordHash) : await verifyAgainstDummy(password);
    if (!user || !valid || !user.active || !user.company.active) throw unauthorized('Wrong e-mail or password.');

    return { token: signUserToken(user), expiresIn: env.JWT_EXPIRES_IN };
}

export async function getMe(actor: CompanyUserActor) {
    return prisma.companyUser.findUniqueOrThrow({
        where: { id: actor.userId },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
            company: { select: { id: true, name: true, cnpj: true } },
        },
    });
}

/** Signs the user out everywhere: every token issued so far stops working. */
export async function logout(actor: CompanyUserActor): Promise<void> {
    await prisma.companyUser.update({ where: { id: actor.userId }, data: { tokenVersion: { increment: 1 } } });
}

/** Requires the current password. Other sessions are signed out and a fresh token is returned. */
export async function changePassword(actor: CompanyUserActor, input: z.infer<typeof changePasswordSchema>) {
    const user = await prisma.companyUser.findUniqueOrThrow({
        where: { id: actor.userId },
        select: { passwordHash: true },
    });
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
        throw badRequest('wrong_password', 'The current password is wrong.');
    }
    if (input.currentPassword === input.newPassword) {
        throw badRequest('same_password', 'The new password must be different from the current one.');
    }

    const updated = await prisma.companyUser.update({
        where: { id: actor.userId },
        data: { passwordHash: await hashPassword(input.newPassword), tokenVersion: { increment: 1 } },
        select: { id: true, companyId: true, role: true, tokenVersion: true },
    });
    return { token: signUserToken(updated), expiresIn: env.JWT_EXPIRES_IN };
}

/** Re-authentication for sensitive actions, such as creating an API key. */
export async function confirmPassword(actor: CompanyUserActor, password: string): Promise<void> {
    const user = await prisma.companyUser.findUniqueOrThrow({
        where: { id: actor.userId },
        select: { passwordHash: true },
    });
    if (!(await verifyPassword(password, user.passwordHash))) {
        throw badRequest('wrong_password', 'The password is wrong.');
    }
}
