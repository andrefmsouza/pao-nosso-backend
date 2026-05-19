import { Client, GatewayIntentBits } from 'discord.js';

class Discord {
    private client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
    });

    private channelId: string;

    constructor(channelId: string) {
        this.channelId = channelId;
        this.client.login(process.env.DISCORD_TOKEN);
    }

    public async sendMessage(message: string): Promise<boolean> {
        try {
            const channel = await this.client.channels.fetch(this.channelId);
            if (channel && channel.isTextBased() && 'send' in channel) {
                await (channel as any).send(message);
                return true;
            }
            return false;
        } catch (err) {
            console.error('Discord sendMessage error:', err);
            return false;
        }
    }
}

export default Discord;
