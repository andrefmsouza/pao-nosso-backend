import { z } from 'zod';
import { cnpjSchema } from '../../lib/cnpj.js';
import { conflict } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { emailSchema, newPasswordSchema } from '../../lib/validation.js';
import { startSession } from '../auth/sessions.js';
import { issueUserToken } from '../auth/user-tokens.js';
import { emails, queueEmail } from '../emails/emails.service.js';

export const registerCompanySchema = z.object({
    companyName: z.string().trim().min(2).max(120),
    cnpj: cnpjSchema,
    email: emailSchema,
    name: z.string().trim().min(2).max(120),
    password: newPasswordSchema,
});

/**
 * Creates the company and its first user, who becomes the company admin, and logs them in.
 * A verification e-mail goes out in the same transaction; until it is confirmed the admin can
 * look around but cannot order, invite people or create API keys.
 */
export async function registerCompany(input: z.infer<typeof registerCompanySchema>) {
    const [existingCompany, existingUser] = await Promise.all([
        prisma.company.findFirst({
            where: { OR: [{ cnpj: input.cnpj }, { email: input.email }] },
            select: { id: true },
        }),
        prisma.companyUser.findUnique({ where: { email: input.email }, select: { id: true } }),
    ]);
    if (existingCompany || existingUser) {
        throw conflict('company_exists', 'A company or user with this CNPJ or e-mail already exists.');
    }

    const passwordHash = await hashPassword(input.password);
    return prisma.$transaction(async (tx) => {
        const company = await tx.company.create({
            data: { name: input.companyName, cnpj: input.cnpj, email: input.email },
            select: { id: true, name: true },
        });
        const user = await tx.companyUser.create({
            data: { companyId: company.id, name: input.name, email: input.email, passwordHash, role: 'admin' },
            select: { id: true, name: true, email: true, role: true, tokenVersion: true },
        });
        const token = await issueUserToken(tx, user.id, 'verify_email');
        await queueEmail(tx, emails.verifyEmail(user.email, user.name, token));

        const { tokenVersion, ...publicUser } = user;
        const session = await startSession(tx, { id: user.id, companyId: company.id, tokenVersion });
        return { ...session, company, user: { ...publicUser, emailVerified: false } };
    });
}
