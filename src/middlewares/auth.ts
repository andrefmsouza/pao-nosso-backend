import { NextFunction, Request, Response } from 'express';
import JWT from 'jsonwebtoken';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { AppError } from '../utils/AppError';
import { prisma } from '../config/prisma';

dotenv.config();

interface JWTUser {
    id: string;
    email: string;
    role: string;
    companyId: string;
}

export class Auth {
    // Autenticação JWT para usuários de empresa (Company)
    static async private(req: Request, res: Response, next: NextFunction) {
        try {
            const token = req.headers.authorization?.split(' ')[1];
            if (!token) throw new AppError('Não autorizado.', 403);

            const user = JWT.verify(token, process.env.JWT_SECRET_KEY as string);
            res.locals.userData = user;
            next();
        } catch {
            next(new AppError('Não autorizado.', 403));
        }
    }

    // Autenticação JWT restrita a admins da empresa
    static async admin(req: Request, res: Response, next: NextFunction) {
        try {
            const token = req.headers.authorization?.split(' ')[1];
            if (!token) throw new AppError('Não autorizado.', 403);

            const user = JWT.verify(token, process.env.JWT_SECRET_KEY as string) as JWTUser;
            if (user.role !== 'admin') throw new AppError('Não autorizado.', 403);

            res.locals.userData = user;
            next();
        } catch {
            next(new AppError('Não autorizado.', 403));
        }
    }

    // Autenticação via API key para padarias (header: x-api-key)
    static async bakery(req: Request, res: Response, next: NextFunction) {
        try {
            const apiKey = req.headers['x-api-key'] as string;
            if (!apiKey) throw new AppError('Não autorizado.', 403);

            const bakery = await prisma.bakery.findFirst({
                where: { apiKey, active: true },
                select: { id: true, name: true },
            });

            if (!bakery) throw new AppError('Não autorizado.', 403);

            res.locals.bakeryData = bakery;
            next();
        } catch (err) {
            next(err instanceof AppError ? err : new AppError('Não autorizado.', 403));
        }
    }

    // Autenticação via CompanyApiKey para MCP server e bots (header: x-api-key)
    static async apiKey(req: Request, res: Response, next: NextFunction) {
        try {
            const rawKey = req.headers['x-api-key'] as string;
            if (!rawKey) throw new AppError('Não autorizado.', 403);

            const keyHash = crypto
                .createHmac('sha256', process.env.SALT_PASSWORD as string)
                .update(rawKey)
                .digest('hex');

            const apiKey = await prisma.companyApiKey.findFirst({
                where: { keyHash, active: true },
                select: { id: true, companyId: true, label: true },
            });

            if (!apiKey) throw new AppError('Não autorizado.', 403);

            // Atualiza last_used_at de forma não bloqueante
            prisma.companyApiKey
                .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
                .catch(() => {});

            res.locals.userData = {
                companyId: apiKey.companyId,
                apiKeyId: apiKey.id,
                placedVia: 'mcp',
            };
            next();
        } catch (err) {
            next(err instanceof AppError ? err : new AppError('Não autorizado.', 403));
        }
    }

    // Aceita JWT ou CompanyApiKey (para endpoints usados por ambos)
    static async privateOrApiKey(req: Request, res: Response, next: NextFunction) {
        const token = req.headers.authorization?.split(' ')[1];
        if (token) return Auth.private(req, res, next);
        return Auth.apiKey(req, res, next);
    }
}
