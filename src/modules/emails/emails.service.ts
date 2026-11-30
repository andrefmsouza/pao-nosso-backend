import type { Prisma } from '@prisma/client';
import { env } from '../../config/env.js';

type Db = Pick<Prisma.TransactionClient, 'emailMessage'>;

export interface Email {
    to: string;
    subject: string;
    text: string;
}

/**
 * Adds an e-mail to the outbox. Pass the transaction of the change that triggers it, so the
 * e-mail is sent if and only if the change commits. The worker does the sending.
 */
export async function queueEmail(db: Db, email: Email): Promise<void> {
    await db.emailMessage.create({ data: email });
}

const link = (path: string, token: string) => `${env.APP_URL}${path}?token=${encodeURIComponent(token)}`;

const signature = '\n\nPão Nosso';

export const emails = {
    verifyEmail: (to: string, name: string, token: string): Email => ({
        to,
        subject: 'Confirm your e-mail',
        text:
            `Hi ${name},\n\nConfirm your e-mail to start ordering:\n${link('/verify-email', token)}\n\n` +
            `The link expires in 24 hours. If you did not create an account, ignore this message.${signature}`,
    }),

    invitation: (to: string, name: string, companyName: string, token: string): Email => ({
        to,
        subject: `You were invited to ${companyName} on Pão Nosso`,
        text:
            `Hi ${name},\n\nYou were invited to order breakfast for ${companyName}. ` +
            `Choose a password to join:\n${link('/accept-invitation', token)}\n\nThe link expires in 7 days.${signature}`,
    }),

    passwordReset: (to: string, name: string, token: string): Email => ({
        to,
        subject: 'Reset your password',
        text:
            `Hi ${name},\n\nChoose a new password here:\n${link('/reset-password', token)}\n\n` +
            `The link expires in 1 hour. If you did not ask for it, ignore this message: your password stays the same.${signature}`,
    }),

    passwordChanged: (to: string, name: string): Email => ({
        to,
        subject: 'Your password was changed',
        text:
            `Hi ${name},\n\nThe password of your Pão Nosso account was just changed and every session was signed out.\n\n` +
            `If it was not you, reset your password right away and tell your company admin.${signature}`,
    }),

    apiKeyCreated: (to: string, name: string, label: string, prefix: string, expiresAt: Date): Email => ({
        to,
        subject: 'A new API key was created',
        text:
            `Hi ${name},\n\nAn API key was created in your company account: "${label}" (${prefix}…), ` +
            `valid until ${expiresAt.toISOString().slice(0, 10)}.\n\nIf it was not you, revoke it and change your password.${signature}`,
    }),

    bakeryReviewed: (
        to: string,
        bakeryName: string,
        status: 'approved' | 'rejected' | 'suspended',
        reason?: string,
    ) => ({
        to,
        subject:
            status === 'approved'
                ? `${bakeryName} is live on Pão Nosso`
                : `${bakeryName}: update on your Pão Nosso account`,
        text:
            status === 'approved'
                ? `Good news: ${bakeryName} was approved. Your products are now visible and companies can order them.${signature}`
                : `${bakeryName} was ${status}.${reason ? `\n\nReason: ${reason}` : ''}\n\nReply to this e-mail if you have questions.${signature}`,
    }),

    orderRejected: (
        to: string,
        details: { bakeryName: string; orderId: string; deliveryDate: string; reason: string | null },
    ): Email => ({
        to,
        subject: `${details.bakeryName} cannot deliver your order for ${details.deliveryDate}`,
        text:
            `${details.bakeryName} rejected its part of order ${details.orderId} (delivery on ${details.deliveryDate}).` +
            `${details.reason ? `\n\nReason: ${details.reason}` : ''}\n\n` +
            `The other bakeries in the order are not affected. You can order these items from another bakery.${signature}`,
    }),
};
