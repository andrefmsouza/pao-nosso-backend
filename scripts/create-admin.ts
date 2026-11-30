// Creates a platform admin: npm run admin:create -- admin@example.com "Ana Admin"
// Prints a random password once. Platform admins cannot sign up through the API on purpose.
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { hashPassword } from '../src/lib/password.js';

const [email, name] = process.argv.slice(2);
const input = z
    .object({ email: z.email().transform((value) => value.toLowerCase()), name: z.string().trim().min(2) })
    .safeParse({ email, name });

if (!input.success) {
    console.error('Usage: npm run admin:create -- <email> "<name>"');
    process.exit(1);
}

const prisma = new PrismaClient();
const password = randomBytes(18).toString('base64url');

try {
    await prisma.platformAdmin.create({
        data: { email: input.data.email, name: input.data.name, passwordHash: await hashPassword(password) },
    });
    console.log(`Platform admin ${input.data.email} created.`);
    console.log(`Password (shown only now): ${password}`);
} catch (error) {
    console.error('Could not create the admin. Does the e-mail already exist?', error);
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}
