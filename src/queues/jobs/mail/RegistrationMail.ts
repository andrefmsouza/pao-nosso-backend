import Mail from '../../../config/nodemailer';

export default {
    key: 'RegistrationMail',

    async handle({ data }: { data: any }) {
        const { user } = data;
        try {
            await Mail.sendMail({
                from: process.env.MAIL_FROM ?? 'Pão Nosso <noreply@paonosso.com>',
                to: `${user.name} <${user.email}>`,
                subject: 'Bem-vindo ao Pão Nosso!',
                html: `
                    <h2>Olá, ${user.name}! 🥐</h2>
                    <p>Sua empresa foi cadastrada com sucesso no <strong>Pão Nosso</strong>.</p>
                    <p>Agora você pode navegar pelo catálogo de padarias, comparar preços e fazer pedidos diários de café da manhã para sua equipe.</p>
                    <p>Bom apetite!</p>
                `,
            });
            return { status: 'success' };
        } catch (err) {
            console.error('RegistrationMail error:', err);
            return { status: 'error', error: err };
        }
    },
};
