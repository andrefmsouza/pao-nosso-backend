import crypto from 'crypto';
import { prisma } from '../config/prisma';
import { apiKeyCreateSchema } from '../validators/companies.validator';

function hashKey(rawKey: string): string {
    return crypto
        .createHmac('sha256', process.env.SALT_PASSWORD as string)
        .update(rawKey)
        .digest('hex');
}

export class CompanyApiKeys {
    static async create(data: any): Promise<any> {
        const validated = apiKeyCreateSchema.parse(data);

        const company = await prisma.company.findFirst({
            where: { id: validated.companyId, active: true },
        });
        if (!company) throw { status: 404, message: 'Empresa não encontrada.' };

        // Gera chave legível e armazena apenas o hash
        const rawKey = 'cpk_' + crypto.randomBytes(24).toString('hex');
        const keyHash = hashKey(rawKey);

        await prisma.companyApiKey.create({
            data: { companyId: validated.companyId, label: validated.label, keyHash },
        });

        // A chave raw é retornada UMA ÚNICA VEZ — não é armazenada em plain text
        return { key: rawKey, label: validated.label };
    }

    static async list(data: any): Promise<any> {
        const { companyId } = data;

        const keys = await prisma.companyApiKey.findMany({
            where: { companyId, active: true },
            select: { id: true, label: true, createdAt: true, lastUsedAt: true },
            orderBy: { createdAt: 'desc' },
        });
        return keys;
    }

    static async revoke(data: any): Promise<any> {
        const { id, companyId } = data;

        const key = await prisma.companyApiKey.findFirst({
            where: { id, companyId, active: true },
        });
        if (!key) throw { status: 404, message: 'API key não encontrada.' };

        await prisma.companyApiKey.update({ where: { id }, data: { active: false } });
        return {};
    }
}
