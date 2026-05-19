import crypto from 'crypto';
import JWT from 'jsonwebtoken';
import { prisma } from '../config/prisma';
import { SQSQueue } from '../queues/sqs';
import { companyRegisterSchema, companyLoginSchema } from '../validators/companies.validator';

function hashPassword(password: string): string {
    return crypto
        .createHmac('sha512', process.env.SALT_PASSWORD as string)
        .update(password)
        .digest('hex');
}

export class Companies {
    static async register(data: any): Promise<any> {
        const validated = companyRegisterSchema.parse(data);

        const result = await prisma.$transaction(async (tx) => {
            const existing = await tx.company.findFirst({
                where: { OR: [{ email: validated.email }, { cnpj: validated.cnpj }] },
            });
            if (existing) throw { status: 400, message: 'Já existe uma empresa com este e-mail ou CNPJ.' };

            const existingUser = await tx.companyUser.findFirst({
                where: { email: validated.email },
            });
            if (existingUser) throw { status: 400, message: 'E-mail já cadastrado.' };

            const company = await tx.company.create({
                data: { name: validated.companyName, cnpj: validated.cnpj, email: validated.email },
            });

            const user = await tx.companyUser.create({
                data: {
                    companyId: company.id,
                    name: validated.userName,
                    email: validated.email,
                    password: hashPassword(validated.password),
                    role: 'admin',
                },
            });

            return { companyId: company.id, userId: user.id, email: user.email, name: user.name };
        });

        await SQSQueue.sendMessages(
            { key: 'RegistrationMail', data: { user: { name: result.name, email: result.email } } },
            'mail'
        );

        const token = JWT.sign(
            { id: result.userId, email: result.email, role: 'admin', companyId: result.companyId },
            process.env.JWT_SECRET_KEY as string,
            { expiresIn: '24h' }
        );

        return { token, companyId: result.companyId };
    }

    static async login(data: any): Promise<any> {
        const validated = companyLoginSchema.parse(data);

        const user = await prisma.companyUser.findFirst({
            where: { email: validated.email, password: hashPassword(validated.password), active: true },
            select: { id: true, email: true, role: true, companyId: true, name: true },
        });
        if (!user) throw { status: 400, message: 'E-mail e/ou senha incorretos.' };

        const token = JWT.sign(
            { id: user.id, email: user.email, role: user.role, companyId: user.companyId },
            process.env.JWT_SECRET_KEY as string,
            { expiresIn: '24h' }
        );

        return { token };
    }

    static async me(data: any): Promise<any> {
        const { id } = data.userData;

        const user = await prisma.companyUser.findFirst({
            where: { id, active: true },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                createdAt: true,
                company: { select: { id: true, name: true, cnpj: true } },
            },
        });
        if (!user) throw { status: 400, message: 'Usuário não encontrado.' };
        return user;
    }
}
