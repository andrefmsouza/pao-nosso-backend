import { z } from 'zod';
import { env } from '../../config/env.js';
import { cnpjSchema } from '../../lib/cnpj.js';
import { conflict, unauthorized } from '../../lib/errors.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { signUserToken, type CompanyUserActor } from '../../middleware/auth.js';

const emailSchema = z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase());

export const registerCompanySchema = z.object({
    companyName: z.string().trim().min(2).max(120),
    cnpj: cnpjSchema,
    email: emailSchema,
    name: z.string().trim().min(2).max(120),
    password: z.string().min(8, 'Use at least 8 characters.').max(128),
});

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });

/** Creates the company and its first user, who becomes the company admin. */
export async function registerCompany(input: z.infer<typeof registerCompanySchema>) {
    const [company, user] = await Promise.all([
        prisma.company.findFirst({
            where: { OR: [{ cnpj: input.cnpj }, { email: input.email }] },
            select: { id: true },
        }),
        prisma.companyUser.findUnique({ where: { email: input.email }, select: { id: true } }),
    ]);
    if (company || user) throw conflict('company_exists', 'A company or user with this CNPJ or e-mail already exists.');

    const passwordHash = await hashPassword(input.password);
    const created = await prisma.company.create({
        data: {
            name: input.companyName,
            cnpj: input.cnpj,
            email: input.email,
            users: { create: { name: input.name, email: input.email, passwordHash, role: 'admin' } },
        },
        select: { id: true, name: true, users: { select: { id: true, name: true, email: true, role: true } } },
    });

    const admin = created.users[0];
    if (!admin) throw new Error('Company was created without its admin user');
    return {
        token: signUserToken({ id: admin.id, companyId: created.id, role: admin.role }),
        expiresIn: env.JWT_EXPIRES_IN,
        company: { id: created.id, name: created.name },
        user: admin,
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
