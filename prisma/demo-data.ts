// Fixed credentials for the local demo. They are public on purpose: never use them in a real deployment.

export const DEMO_PASSWORD = 'demo-password-123';
export const DEMO_BAKERY_PORT = 4000;
export const DEMO_ADMIN = { name: 'Platform Admin', email: 'admin@paonosso.example' };

export interface DemoBakery {
    slug: string;
    name: string;
    cnpjBase: string;
    email: string;
    apiKey: string;
    webhookSecret: string;
    /** The demo receiver answers 503 to the first attempts, to show retries working */
    flaky?: boolean;
    products: Array<[name: string, description: string, price: string, unit: 'un' | 'kg' | 'slice']>;
}

export const DEMO_BAKERIES: DemoBakery[] = [
    {
        slug: 'pao-de-mel',
        name: 'Padaria Pão de Mel',
        cnpjBase: '112223330001',
        email: 'contato@paodemel.example',
        apiKey: 'bak_demo_pao_de_mel_0000000000000000000000000000',
        webhookSecret: 'whsec_demo_pao_de_mel_000000000000000000000000000',
        products: [
            ['Pão Francês', 'Crusty white roll, baked every morning', '0.80', 'un'],
            ['Croissant de Manteiga', 'Butter croissant', '8.90', 'un'],
            ['Pão de Batata', 'Soft potato bread roll', '3.20', 'un'],
            ['Bolo de Cenoura', 'Carrot cake with chocolate frosting', '12.00', 'slice'],
            ['Pão de Queijo', 'Cheese bread from Minas Gerais', '3.50', 'un'],
            ['Café com Leite', 'Coffee with milk, 300 ml', '9.00', 'un'],
            ['Suco de Laranja', 'Fresh orange juice, 300 ml', '8.50', 'un'],
        ],
    },
    {
        slug: 'forno-de-minas',
        name: 'Padaria Forno de Minas',
        cnpjBase: '223334440001',
        email: 'pedidos@fornodeminas.example',
        apiKey: 'bak_demo_forno_de_minas_000000000000000000000000',
        webhookSecret: 'whsec_demo_forno_de_minas_0000000000000000000000',
        products: [
            ['Pão de Queijo', 'Cheese bread from Minas Gerais', '2.50', 'un'],
            ['Pão de Queijo Grande', 'Large cheese bread', '4.20', 'un'],
            ['Broa de Milho', 'Cornbread', '3.80', 'un'],
            ['Biscoito de Polvilho', 'Crunchy cassava biscuits', '32.00', 'kg'],
            ['Bolo de Fubá', 'Cornmeal cake with guava paste', '8.00', 'slice'],
            ['Cappuccino', 'Cappuccino with cinnamon', '10.00', 'un'],
            ['Pão Integral', 'Whole wheat bread with seeds', '6.50', 'un'],
        ],
    },
    {
        slug: 'doce-arte',
        name: 'Confeitaria Doce Arte',
        cnpjBase: '334445550001',
        email: 'pedidos@docearte.example',
        apiKey: 'bak_demo_doce_arte_00000000000000000000000000000',
        webhookSecret: 'whsec_demo_doce_arte_0000000000000000000000000000',
        products: [
            ['Brigadeiro', 'Chocolate truffle', '5.00', 'un'],
            ['Brownie', 'Chocolate brownie with walnuts', '9.00', 'un'],
            ['Croissant Recheado', 'Ham and cheese croissant', '12.00', 'un'],
            ['Torta de Morango', 'Strawberry pie', '18.00', 'slice'],
            ['Pão de Queijo', 'Cheese bread with parmesan', '3.90', 'un'],
        ],
    },
    {
        slug: 'padaria-central',
        name: 'Padaria Central',
        cnpjBase: '445556660001',
        email: 'contato@padariacentral.example',
        apiKey: 'bak_demo_padaria_central_00000000000000000000000',
        webhookSecret: 'whsec_demo_padaria_central_000000000000000000000',
        flaky: true,
        products: [
            ['Sanduíche Natural', 'Whole wheat sandwich with chicken and salad', '16.00', 'un'],
            ['Salada de Frutas', 'Seasonal fruit salad', '14.00', 'un'],
            ['Iogurte com Granola', 'Greek yogurt with granola and honey', '13.00', 'un'],
            ['Misto Quente', 'Toasted ham and cheese sandwich', '10.00', 'un'],
            ['Croissant de Manteiga', 'Butter croissant', '7.50', 'un'],
        ],
    },
    {
        slug: 'cafe-do-bairro',
        name: 'Café & Pão do Bairro',
        cnpjBase: '556667770001',
        email: 'ola@cafedobairro.example',
        apiKey: 'bak_demo_cafe_do_bairro_0000000000000000000000000',
        webhookSecret: 'whsec_demo_cafe_do_bairro_00000000000000000000000',
        products: [
            ['Espresso', 'Double espresso', '7.00', 'un'],
            ['Latte', 'Latte macchiato', '12.00', 'un'],
            ['Pão na Chapa', 'Griddled roll with butter', '6.00', 'un'],
            ['Tapioca de Queijo', 'Tapioca crepe with cheese', '11.00', 'un'],
            ['Cuscuz com Ovo', 'Corn couscous with egg', '13.00', 'un'],
        ],
    },
];

export interface DemoCompany {
    name: string;
    cnpjBase: string;
    email: string;
    users: Array<{ name: string; email: string; role: 'admin' | 'member' }>;
    apiKey: { label: string; key: string; maxOrderTotal: string | null };
}

export const DEMO_COMPANIES: DemoCompany[] = [
    {
        name: 'Acme Tecnologia',
        cnpjBase: '667778880001',
        email: 'office@acme.example',
        users: [
            { name: 'João Silva', email: 'joao@acme.example', role: 'admin' },
            { name: 'Maria Santos', email: 'maria@acme.example', role: 'member' },
        ],
        apiKey: {
            label: 'Breakfast agent',
            key: 'cpk_demo_acme_00000000000000000000000000000000000',
            maxOrderTotal: '500.00',
        },
    },
    {
        name: 'StartupXYZ',
        cnpjBase: '778889990001',
        email: 'hello@startupxyz.example',
        users: [
            { name: 'Carlos Oliveira', email: 'carlos@startupxyz.example', role: 'admin' },
            { name: 'Ana Lima', email: 'ana@startupxyz.example', role: 'member' },
        ],
        apiKey: { label: 'Claude', key: 'cpk_demo_startupxyz_000000000000000000000000000000', maxOrderTotal: null },
    },
];
