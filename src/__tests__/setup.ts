import dotenv from 'dotenv';
dotenv.config();

process.env.NODE_ENV       = 'test';
process.env.PORT           = '3001';
process.env.JWT_SECRET_KEY = 'test-jwt-secret-key';
process.env.SALT_PASSWORD  = 'test-salt-for-jest';
process.env.CRON_SECRET    = 'test-cron-secret';
process.env.ORDER_CUTOFF_HOUR = '23'; // Corte às 23h para não bloquear testes de pedido
process.env.DISCORD_CHANNEL_JOBS = '0000000000000000000';
process.env.AWS_REGION     = 'sa-east-1';
process.env.AWS_QUEUE_URL  = 'https://sqs.sa-east-1.amazonaws.com/test/pao-nosso.fifo';
process.env.AWS_QUEUE_CONTINGENCY_URL = 'https://sqs.sa-east-1.amazonaws.com/test/pao-nosso-contingency.fifo';

afterEach(() => {
    jest.clearAllMocks();
});
