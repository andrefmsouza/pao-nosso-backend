import { createTransport, type Transporter } from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { retryDelayMs } from '../webhooks/backoff.js';

export interface MailTransport {
    send(message: { to: string; subject: string; text: string }): Promise<void>;
}

/** Development transport: the e-mail goes to the worker log, links included. */
const logTransport: MailTransport = {
    async send(message) {
        logger.info({ email: message }, `E-mail to ${message.to}: ${message.subject}`);
    },
};

let smtp: Transporter | undefined;

const smtpTransport: MailTransport = {
    async send(message) {
        smtp ??= createTransport(env.SMTP_URL);
        await smtp.sendMail({ from: env.MAIL_FROM, ...message });
    },
};

let transport: MailTransport = env.MAIL_TRANSPORT === 'smtp' ? smtpTransport : logTransport;

/** Tests swap the transport to capture or fail deliveries. */
export function setMailTransport(next: MailTransport): void {
    transport = next;
}

/** Same claiming strategy as webhooks: several workers can run without sending an e-mail twice at once. */
async function claimDueEmails(limit: number): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
        UPDATE email_messages
        SET status = 'processing', locked_at = now(), attempts = attempts + 1, updated_at = now()
        WHERE id IN (
            SELECT id FROM email_messages
            WHERE (status = 'pending' AND next_attempt_at <= now())
               OR (status = 'processing' AND locked_at < now() - interval '5 minutes')
            ORDER BY next_attempt_at
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
        )
        RETURNING id`;
    return rows.map((row) => row.id);
}

async function sendEmail(id: string): Promise<void> {
    const message = await prisma.emailMessage.findUnique({ where: { id } });
    if (!message || message.status !== 'processing' || message.text === null) return;

    try {
        await transport.send({ to: message.to, subject: message.subject, text: message.text });
        // The body can hold a single-use link: once sent, there is no reason to keep it
        await prisma.emailMessage.update({
            where: { id },
            data: { status: 'sent', sentAt: new Date(), text: null, lockedAt: null, lastError: null },
        });
    } catch (error) {
        const lastError = error instanceof Error ? error.message : String(error);
        const giveUp = message.attempts >= env.MAIL_MAX_ATTEMPTS;
        await prisma.emailMessage.update({
            where: { id },
            data: giveUp
                ? { status: 'failed', text: null, lockedAt: null, lastError }
                : {
                      status: 'pending',
                      lockedAt: null,
                      lastError,
                      nextAttemptAt: new Date(Date.now() + retryDelayMs(message.attempts)),
                  },
        });
        logger.warn({ emailId: id, attempt: message.attempts, giveUp, err: error }, 'Could not send e-mail');
    }
}

/** Claims and sends one batch. Returns how many e-mails were processed. */
export async function runEmailCycle(batchSize = 10): Promise<number> {
    const ids = await claimDueEmails(batchSize);
    for (const id of ids) await sendEmail(id);
    return ids.length;
}
