import dotenv from 'dotenv';
dotenv.config();

import crypto from 'crypto';
import * as jobs from './jobs/jobs';
import { SQSClient, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';

export class SQSQueue {
    public static EXECUTING = false;

    private static readonly sqsClient = new SQSClient({
        region: process.env.AWS_REGION,
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID as string,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY as string,
        },
    });

    public static async sendMessages(body: any, groupId: string, contingency = false) {
        try {
            const command = new SendMessageCommand({
                MessageBody: JSON.stringify(body),
                QueueUrl: contingency
                    ? process.env.AWS_QUEUE_CONTINGENCY_URL
                    : process.env.AWS_QUEUE_URL,
                MessageGroupId: groupId,
                MessageDeduplicationId: 'jobs-' + crypto.randomUUID(),
            });

            const data = await SQSQueue.sqsClient.send(command);
            return { status: 'success', messageId: data.MessageId };
        } catch (err) {
            console.error('SQS sendMessages error:', body, groupId, err);
            return { status: 'error', error: err };
        }
    }

    public static async deleteMessage(receiptHandle: any, contingency = false) {
        try {
            const command = new DeleteMessageCommand({
                QueueUrl: contingency
                    ? process.env.AWS_QUEUE_CONTINGENCY_URL
                    : process.env.AWS_QUEUE_URL,
                ReceiptHandle: receiptHandle,
            });
            await SQSQueue.sqsClient.send(command);
            return { status: 'success' };
        } catch (err) {
            console.error('SQS deleteMessage error:', err);
            return { status: 'error', error: err };
        }
    }

    public static async moveContingencyMessagesToQueue() {
        try {
            const command = new ReceiveMessageCommand({
                QueueUrl: process.env.AWS_QUEUE_CONTINGENCY_URL,
                MaxNumberOfMessages: 10,
                VisibilityTimeout: 0,
                WaitTimeSeconds: 0,
            });

            const response = await SQSQueue.sqsClient.send(command);
            if (!response.Messages) {
                console.log('Nenhuma mensagem na contingência para mover.');
                return;
            }

            for (const message of response.Messages) {
                const messageBody = JSON.parse(message.Body as string);
                await SQSQueue.sendMessages(
                    messageBody,
                    message.MessageAttributes?.GroupId?.StringValue ?? 'default'
                );
                await SQSQueue.deleteMessage(message.ReceiptHandle, true);
                console.log(`Mensagem ${message.MessageId} movida de volta para a fila principal.`);
            }
        } catch (err) {
            console.error('SQS moveContingencyMessages error:', err);
        }
    }

    public static async receiveMessages() {
        const maxRetries = 10;

        try {
            const command = new ReceiveMessageCommand({
                QueueUrl: process.env.AWS_QUEUE_URL,
                MaxNumberOfMessages: 5,
                VisibilityTimeout: 5,
                WaitTimeSeconds: 0,
            });

            const response = await SQSQueue.sqsClient.send(command);

            if (!response.Messages) {
                console.log('Nenhuma mensagem na fila.');
                return { status: 'success' };
            }

            console.log(`Processando ${response.Messages.length} mensagem(ns)...`);

            for (const message of response.Messages) {
                await SQSQueue.deleteMessage(message.ReceiptHandle);

                const messageBody = JSON.parse(message.Body as string);
                const attemptCount = messageBody.attemptCount ?? 1;

                // @ts-ignore
                const job = messageBody.key && jobs[messageBody.key];

                if (job) {
                    const result = await job.handle(messageBody);
                    console.log(`Job ${messageBody.key} resultado:`, result);

                    if (result.status === 'error') {
                        if (attemptCount < maxRetries) {
                            messageBody.attemptCount = attemptCount + 1;
                            await SQSQueue.sendMessages(
                                messageBody,
                                message.MessageAttributes?.GroupId?.StringValue ?? 'default',
                                true
                            );
                        } else {
                            console.error(`Job ${messageBody.key} excedeu ${maxRetries} tentativas. Descartado.`);
                        }
                    }
                } else {
                    console.warn(`Job desconhecido: ${messageBody.key}`);
                }
            }

            console.log('Processamento finalizado.');
            return { status: 'success' };
        } catch (err) {
            console.error('SQS receiveMessages error:', err);
            return { status: 'error', error: err };
        }
    }
}
