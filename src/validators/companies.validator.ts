import { z } from 'zod';

export const companyRegisterSchema = z
    .object({
        companyName: z.string().min(2),
        cnpj: z.string().length(14, 'CNPJ deve ter 14 dígitos'),
        email: z.string().email(),
        userName: z.string().min(2),
        password: z.string().min(6),
        confirmPassword: z.string().min(6),
    })
    .refine((data) => data.password === data.confirmPassword, {
        message: 'As senhas não coincidem.',
        path: ['confirmPassword'],
    });

export const companyLoginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
});

export const apiKeyCreateSchema = z.object({
    label: z.string().min(1).max(100),
    companyId: z.string().uuid(),
});
