import { PrismaClient } from '@prisma/client';
import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

const prisma = new PrismaClient();
const SALT = process.env.SALT_PASSWORD!;

if (!SALT) {
    console.error('SALT_PASSWORD não definido no .env');
    process.exit(1);
}

function hashPassword(pw: string): string {
    return crypto.createHmac('sha512', SALT).update(pw).digest('hex');
}

function hashApiKey(raw: string): string {
    return crypto.createHmac('sha256', SALT).update(raw).digest('hex');
}

function pastDate(daysAgo: number): Date {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    d.setHours(0, 0, 0, 0);
    return d;
}

function cutoffFor(date: Date): Date {
    const d = new Date(date);
    d.setHours(9, 0, 0, 0);
    return d;
}

// ── Credenciais fixas de demo ─────────────────────────────────────────────────
const DEMO_PASSWORD = 'Senha@123';

// Bakery API keys: bak_ + 48 hex chars
const BAK_PAO_MEL  = 'bak_a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6';
const BAK_FORNO    = 'bak_b2c3d4e5f6b2c3d4e5f6b2c3d4e5f6b2c3d4e5f6b2c3d4e5';
const BAK_DOCE     = 'bak_c3d4e5f6c3d4e5f6c3d4e5f6c3d4e5f6c3d4e5f6c3d4e5f6';
const BAK_CENTRAL  = 'bak_d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6';
const BAK_CAFE     = 'bak_e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6';

// Company MCP API keys: cpk_ + 48 hex chars
const CPK_ACME    = 'cpk_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1';
const CPK_STARTUP = 'cpk_b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2';
const CPK_CONSULT = 'cpk_c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3';

// Webhook secrets: 64 hex chars
const WH_SECRET_1 = 'aaaa0001aaaa0001aaaa0001aaaa0001aaaa0001aaaa0001aaaa0001aaaa0001';
const WH_SECRET_2 = 'bbbb0002bbbb0002bbbb0002bbbb0002bbbb0002bbbb0002bbbb0002bbbb0002';
const WH_SECRET_3 = 'cccc0003cccc0003cccc0003cccc0003cccc0003cccc0003cccc0003cccc0003';
const WH_SECRET_4 = 'dddd0004dddd0004dddd0004dddd0004dddd0004dddd0004dddd0004dddd0004';
const WH_SECRET_5 = 'eeee0005eeee0005eeee0005eeee0005eeee0005eeee0005eeee0005eeee0005';

async function main() {
    console.log('🌱 Iniciando seed do Pão Nosso...\n');

    // ── Limpa dados existentes (ordem correta por FK) ─────────────────────────
    await prisma.bakeryDispatch.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.companyApiKey.deleteMany();
    await prisma.companyUser.deleteMany();
    await prisma.company.deleteMany();
    await prisma.product.deleteMany();
    await prisma.bakery.deleteMany();
    console.log('  ✓ Dados anteriores removidos');

    // ── PADARIAS ──────────────────────────────────────────────────────────────
    const [bakPaoMel, bakForno, bakDoce, bakCentral, bakCafe] = await Promise.all([
        prisma.bakery.create({
            data: {
                name: 'Padaria Pão de Mel',
                cnpj: '12345678000195',
                email: 'contato@paodemelo.com.br',
                apiKey: BAK_PAO_MEL,
                webhookUrl: 'http://localhost:9001/webhook/pao-de-mel',
                webhookSecret: WH_SECRET_1,
            },
        }),
        prisma.bakery.create({
            data: {
                name: 'Padaria Forno de Minas',
                cnpj: '23456789000186',
                email: 'forno@fornodeminas.com.br',
                apiKey: BAK_FORNO,
                webhookUrl: 'http://localhost:9001/webhook/forno-de-minas',
                webhookSecret: WH_SECRET_2,
            },
        }),
        prisma.bakery.create({
            data: {
                name: 'Confeitaria Doce Arte',
                cnpj: '34567890000177',
                email: 'pedidos@docearte.com.br',
                apiKey: BAK_DOCE,
                webhookUrl: 'http://localhost:9001/webhook/doce-arte',
                webhookSecret: WH_SECRET_3,
            },
        }),
        prisma.bakery.create({
            data: {
                name: 'Padaria Central',
                cnpj: '45678901000168',
                email: 'contato@padariacentral.com.br',
                apiKey: BAK_CENTRAL,
                webhookUrl: 'http://localhost:9001/webhook/padaria-central',
                webhookSecret: WH_SECRET_4,
            },
        }),
        prisma.bakery.create({
            data: {
                name: 'Café & Pão do Bairro',
                cnpj: '56789012000159',
                email: 'cafepao@cafepao.com.br',
                apiKey: BAK_CAFE,
                webhookUrl: 'http://localhost:9001/webhook/cafe-pao',
                webhookSecret: WH_SECRET_5,
            },
        }),
    ]);
    console.log('  ✓ 5 padarias criadas');

    // ── PRODUTOS ──────────────────────────────────────────────────────────────

    // Padaria Pão de Mel (9 produtos)
    const prodsPaoMel = await Promise.all([
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Pão Francês', description: 'Pão francês fresquinho assado na hora', price: '0.80', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Croissant de Manteiga', description: 'Croissant folhado com manteiga importada', price: '8.90', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Pão de Batata', description: 'Pão de batata macio e fofinho', price: '3.20', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Bolo de Cenoura', description: 'Bolo de cenoura com cobertura de chocolate', price: '12.00', unit: 'slice' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Coxinha de Frango', description: 'Coxinha crocante recheada com frango desfiado', price: '6.50', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Café com Leite', description: 'Café com leite cremoso', price: '9.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Suco de Laranja Natural', description: 'Suco de laranja espremido na hora', price: '8.50', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Rosca Doce', description: 'Rosca doce com cobertura de açúcar', price: '15.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakPaoMel.id, name: 'Pão de Mel', description: 'Pão de mel artesanal recheado com doce de leite', price: '4.50', unit: 'un' } }),
    ]);

    // Padaria Forno de Minas (10 produtos)
    const prodsForno = await Promise.all([
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Pão de Queijo Grande', description: 'Pão de queijo mineiro tamanho grande', price: '4.20', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Pão de Queijo Pequeno', description: 'Pão de queijo mineiro tamanho pequeno', price: '2.50', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Broa de Milho', description: 'Broa de milho da fazenda', price: '3.80', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Biscoito de Polvilho', description: 'Biscoito de polvilho crocante', price: '32.00', unit: 'kg' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Bolo de Fubá', description: 'Bolo de fubá com goiabada', price: '8.00', unit: 'slice' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Pão Integral', description: 'Pão integral com sementes', price: '6.50', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Cappuccino', description: 'Cappuccino cremoso com canela', price: '10.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Esfirra de Carne', description: 'Esfirra assada recheada com carne moída temperada', price: '5.50', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Salgado de Palmito', description: 'Salgado assado de palmito', price: '6.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakForno.id, name: 'Tapioca de Queijo', description: 'Tapioca recheada com queijo minas', price: '9.00', unit: 'un' } }),
    ]);

    // Confeitaria Doce Arte (8 produtos)
    const prodsDoce = await Promise.all([
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Torta de Morango', description: 'Torta de morango com chantilly', price: '18.00', unit: 'slice' } }),
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Brigadeiro Gourmet', description: 'Brigadeiro gourmet de chocolate belga', price: '5.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Cheesecake de Frutas', description: 'Cheesecake com calda de frutas vermelhas', price: '20.00', unit: 'slice' } }),
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Brownie de Chocolate', description: 'Brownie fudge de chocolate com nozes', price: '9.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Macaron', description: 'Macaron francês em diversos sabores', price: '8.50', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Croissant Recheado', description: 'Croissant recheado com presunto e queijo gruyère', price: '12.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Bolo Red Velvet', description: 'Bolo red velvet com cream cheese', price: '16.00', unit: 'slice' } }),
        prisma.product.create({ data: { bakeryId: bakDoce.id, name: 'Açaí na Tigela', description: 'Açaí puro com granola e frutas frescas', price: '22.00', unit: 'un' } }),
    ]);

    // Padaria Central (9 produtos)
    const prodsCentral = await Promise.all([
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Sanduíche Natural', description: 'Sanduíche de pão integral com salada e frango', price: '16.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Wrap de Frango Grelhado', description: 'Wrap de frango grelhado com legumes', price: '18.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Salada de Frutas', description: 'Salada de frutas frescas da estação', price: '14.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Iogurte Grego com Granola', description: 'Iogurte grego natural com granola artesanal e mel', price: '13.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Vitamina de Banana', description: 'Vitamina de banana com aveia e mel', price: '9.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Torrada com Geleia', description: 'Torrada artesanal com geleia caseira', price: '8.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Omelete Recheada', description: 'Omelete com queijo, presunto e tomate', price: '16.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Granola com Iogurte', description: 'Granola artesanal com iogurte natural e frutas', price: '13.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCentral.id, name: 'Pão de Forma Integral', description: 'Pão de forma integral sem glúten', price: '14.00', unit: 'un' } }),
    ]);

    // Café & Pão do Bairro (9 produtos)
    const prodsCafe = await Promise.all([
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Espresso Duplo', description: 'Espresso encorpado com crema perfeita', price: '7.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Latte Macchiato', description: 'Latte macchiato com espuma de leite', price: '12.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Pão na Chapa', description: 'Pão francês na chapa com manteiga', price: '11.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Tapioca Recheada', description: 'Tapioca recheada com frango e queijo coalho', price: '14.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Misto Quente', description: 'Misto quente crocante com presunto e queijo', price: '10.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Achocolatado Gelado', description: 'Achocolatado gelado com leite integral', price: '9.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Beiju de Coco', description: 'Beiju de tapioca com coco ralado e leite condensado', price: '8.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Cuscuz com Ovo', description: 'Cuscuz nordestino com ovo e manteiga', price: '13.00', unit: 'un' } }),
        prisma.product.create({ data: { bakeryId: bakCafe.id, name: 'Mingau de Aveia', description: 'Mingau cremoso de aveia com canela e mel', price: '7.50', unit: 'un' } }),
    ]);

    console.log('  ✓ 45 produtos criados (9 por padaria)');

    // ── EMPRESAS ──────────────────────────────────────────────────────────────
    const [compAcme, compStartup, compConsult] = await Promise.all([
        prisma.company.create({ data: { name: 'Acme Tecnologia Ltda', cnpj: '98765432000100', email: 'empresa@acme.com.br' } }),
        prisma.company.create({ data: { name: 'StartupXYZ Soluções', cnpj: '87654321000111', email: 'empresa@startupxyz.com.br' } }),
        prisma.company.create({ data: { name: 'Consultoria ABC Ltda', cnpj: '76543210000122', email: 'empresa@consultoriaabc.com.br' } }),
    ]);
    console.log('  ✓ 3 empresas criadas');

    // ── USUÁRIOS DE EMPRESA ───────────────────────────────────────────────────
    const hashedPw = hashPassword(DEMO_PASSWORD);

    await Promise.all([
        // Acme
        prisma.companyUser.create({ data: { companyId: compAcme.id, name: 'João Silva', email: 'joao.silva@acme.com.br', password: hashedPw, role: 'admin' } }),
        prisma.companyUser.create({ data: { companyId: compAcme.id, name: 'Maria Santos', email: 'maria.santos@acme.com.br', password: hashedPw, role: 'member' } }),
        // StartupXYZ
        prisma.companyUser.create({ data: { companyId: compStartup.id, name: 'Carlos Oliveira', email: 'carlos.oliveira@startupxyz.com.br', password: hashedPw, role: 'admin' } }),
        prisma.companyUser.create({ data: { companyId: compStartup.id, name: 'Ana Lima', email: 'ana.lima@startupxyz.com.br', password: hashedPw, role: 'member' } }),
        // Consultoria ABC
        prisma.companyUser.create({ data: { companyId: compConsult.id, name: 'Pedro Costa', email: 'pedro.costa@consultoriaabc.com.br', password: hashedPw, role: 'admin' } }),
        prisma.companyUser.create({ data: { companyId: compConsult.id, name: 'Fernanda Rocha', email: 'fernanda.rocha@consultoriaabc.com.br', password: hashedPw, role: 'member' } }),
    ]);
    console.log('  ✓ 6 usuários criados (2 por empresa)');

    // ── API KEYS DE MCP/BOT ───────────────────────────────────────────────────
    await Promise.all([
        prisma.companyApiKey.create({ data: { companyId: compAcme.id, label: 'Bot MCP Acme', keyHash: hashApiKey(CPK_ACME) } }),
        prisma.companyApiKey.create({ data: { companyId: compStartup.id, label: 'Bot MCP StartupXYZ', keyHash: hashApiKey(CPK_STARTUP) } }),
        prisma.companyApiKey.create({ data: { companyId: compConsult.id, label: 'Bot MCP Consultoria', keyHash: hashApiKey(CPK_CONSULT) } }),
    ]);
    console.log('  ✓ 3 API keys de MCP criadas');

    // ── PEDIDOS HISTÓRICOS ────────────────────────────────────────────────────
    type ItemSpec = { productId: string; bakeryId: string; quantity: number; unitPrice: number };
    type DispatchSpec = { bakeryId: string; status: 'delivered' | 'failed' | 'pending'; attempts: number; responseStatus: number | null };
    type OrderSpec = {
        companyId: string;
        daysAgo: number;
        status: 'confirmed' | 'partial' | 'failed' | 'cancelled';
        placedVia: 'api' | 'mcp';
        items: ItemSpec[];
        dispatches: DispatchSpec[];
    };

    const orderSpecs: OrderSpec[] = [
        // ── Acme Tecnologia (8 pedidos) ───────────────────────────────────────
        {
            companyId: compAcme.id, daysAgo: 28, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[0].id, bakeryId: bakPaoMel.id, quantity: 25, unitPrice: 0.80 },  // Pão Francês
                { productId: prodsForno[1].id,  bakeryId: bakForno.id,  quantity: 30, unitPrice: 2.50 },  // Pão de Queijo Peq
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakForno.id,  status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compAcme.id, daysAgo: 26, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsPaoMel[1].id, bakeryId: bakPaoMel.id, quantity: 10, unitPrice: 8.90 },  // Croissant
                { productId: prodsForno[0].id,  bakeryId: bakForno.id,  quantity: 5,  unitPrice: 4.20 },  // Pão de Queijo Grande
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakForno.id,  status: 'delivered', attempts: 2, responseStatus: 200 },
            ],
        },
        {
            companyId: compAcme.id, daysAgo: 24, status: 'partial', placedVia: 'api',
            items: [
                { productId: prodsForno[6].id,   bakeryId: bakForno.id,   quantity: 20, unitPrice: 10.00 }, // Cappuccino
                { productId: prodsCentral[7].id, bakeryId: bakCentral.id, quantity: 15, unitPrice: 13.00 }, // Granola
            ],
            dispatches: [
                { bakeryId: bakForno.id,   status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakCentral.id, status: 'failed',    attempts: 3, responseStatus: 503 },
            ],
        },
        {
            companyId: compAcme.id, daysAgo: 21, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[0].id, bakeryId: bakPaoMel.id, quantity: 30, unitPrice: 0.80 },
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compAcme.id, daysAgo: 19, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsCafe[4].id,  bakeryId: bakCafe.id,  quantity: 15, unitPrice: 10.00 }, // Misto Quente
                { productId: prodsDoce[3].id,  bakeryId: bakDoce.id,  quantity: 10, unitPrice: 9.00  }, // Brownie
            ],
            dispatches: [
                { bakeryId: bakCafe.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakDoce.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compAcme.id, daysAgo: 14, status: 'failed', placedVia: 'api',
            items: [
                { productId: prodsForno[1].id,  bakeryId: bakForno.id,   quantity: 25, unitPrice: 2.50  }, // Pão de Queijo Peq
                { productId: prodsCentral[0].id, bakeryId: bakCentral.id, quantity: 20, unitPrice: 16.00 }, // Sanduíche
            ],
            dispatches: [
                { bakeryId: bakForno.id,   status: 'failed', attempts: 3, responseStatus: 500 },
                { bakeryId: bakCentral.id, status: 'failed', attempts: 3, responseStatus: 500 },
            ],
        },
        {
            companyId: compAcme.id, daysAgo: 7, status: 'cancelled', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[0].id, bakeryId: bakPaoMel.id, quantity: 30, unitPrice: 0.80 },
                { productId: prodsDoce[1].id,   bakeryId: bakDoce.id,   quantity: 5,  unitPrice: 5.00 }, // Brigadeiro
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'pending', attempts: 0, responseStatus: null },
                { bakeryId: bakDoce.id,   status: 'pending', attempts: 0, responseStatus: null },
            ],
        },
        {
            companyId: compAcme.id, daysAgo: 3, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsForno[6].id, bakeryId: bakForno.id, quantity: 20, unitPrice: 10.00 }, // Cappuccino
            ],
            dispatches: [
                { bakeryId: bakForno.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },

        // ── StartupXYZ Soluções (7 pedidos) ──────────────────────────────────
        {
            companyId: compStartup.id, daysAgo: 27, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsCafe[3].id, bakeryId: bakCafe.id, quantity: 15, unitPrice: 14.00 }, // Tapioca Recheada
            ],
            dispatches: [
                { bakeryId: bakCafe.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compStartup.id, daysAgo: 25, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsForno[0].id, bakeryId: bakForno.id, quantity: 20, unitPrice: 4.20  }, // Pão de Queijo Grande
                { productId: prodsDoce[7].id,  bakeryId: bakDoce.id,  quantity: 10, unitPrice: 22.00 }, // Açaí
            ],
            dispatches: [
                { bakeryId: bakForno.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakDoce.id,  status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compStartup.id, daysAgo: 22, status: 'partial', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[0].id, bakeryId: bakPaoMel.id, quantity: 30, unitPrice: 0.80 }, // Pão Francês
                { productId: prodsForno[1].id,  bakeryId: bakForno.id,  quantity: 25, unitPrice: 2.50 }, // Pão de Queijo Peq
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakForno.id,  status: 'failed',    attempts: 3, responseStatus: 404 },
            ],
        },
        {
            companyId: compStartup.id, daysAgo: 18, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsDoce[0].id, bakeryId: bakDoce.id, quantity: 10, unitPrice: 18.00 }, // Torta de Morango
            ],
            dispatches: [
                { bakeryId: bakDoce.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compStartup.id, daysAgo: 15, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsCafe[0].id,  bakeryId: bakCafe.id,   quantity: 20, unitPrice: 7.00  }, // Espresso
                { productId: prodsCentral[0].id, bakeryId: bakCentral.id, quantity: 15, unitPrice: 16.00 }, // Sanduíche
            ],
            dispatches: [
                { bakeryId: bakCafe.id,   status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakCentral.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compStartup.id, daysAgo: 10, status: 'failed', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[2].id, bakeryId: bakPaoMel.id, quantity: 25, unitPrice: 3.20 }, // Pão de Batata
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'failed', attempts: 3, responseStatus: 500 },
            ],
        },
        {
            companyId: compStartup.id, daysAgo: 2, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsForno[0].id, bakeryId: bakForno.id, quantity: 30, unitPrice: 4.20 }, // Pão de Queijo Grande
            ],
            dispatches: [
                { bakeryId: bakForno.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },

        // ── Consultoria ABC (7 pedidos) ───────────────────────────────────────
        {
            companyId: compConsult.id, daysAgo: 29, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsCafe[1].id,   bakeryId: bakCafe.id,   quantity: 20, unitPrice: 12.00 }, // Latte Macchiato
                { productId: prodsCentral[1].id, bakeryId: bakCentral.id, quantity: 10, unitPrice: 18.00 }, // Wrap
            ],
            dispatches: [
                { bakeryId: bakCafe.id,   status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakCentral.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compConsult.id, daysAgo: 23, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[4].id, bakeryId: bakPaoMel.id, quantity: 15, unitPrice: 6.50 }, // Coxinha
                { productId: prodsForno[7].id,  bakeryId: bakForno.id,  quantity: 20, unitPrice: 5.50 }, // Esfirra
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakForno.id,  status: 'delivered', attempts: 2, responseStatus: 200 },
            ],
        },
        {
            companyId: compConsult.id, daysAgo: 17, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsDoce[4].id, bakeryId: bakDoce.id, quantity: 25, unitPrice: 8.50 }, // Macaron
            ],
            dispatches: [
                { bakeryId: bakDoce.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compConsult.id, daysAgo: 13, status: 'partial', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[0].id, bakeryId: bakPaoMel.id, quantity: 30, unitPrice: 0.80  }, // Pão Francês
                { productId: prodsForno[6].id,  bakeryId: bakForno.id,  quantity: 20, unitPrice: 10.00 }, // Cappuccino
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakForno.id,  status: 'failed',    attempts: 3, responseStatus: 503 },
            ],
        },
        {
            companyId: compConsult.id, daysAgo: 8, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsCafe[2].id, bakeryId: bakCafe.id, quantity: 15, unitPrice: 11.00 }, // Pão na Chapa
            ],
            dispatches: [
                { bakeryId: bakCafe.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compConsult.id, daysAgo: 5, status: 'confirmed', placedVia: 'mcp',
            items: [
                { productId: prodsDoce[2].id, bakeryId: bakDoce.id, quantity: 10, unitPrice: 20.00 }, // Cheesecake
                { productId: prodsForno[4].id, bakeryId: bakForno.id, quantity: 10, unitPrice: 8.00 }, // Bolo de Fubá
            ],
            dispatches: [
                { bakeryId: bakDoce.id,  status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakForno.id, status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
        {
            companyId: compConsult.id, daysAgo: 1, status: 'confirmed', placedVia: 'api',
            items: [
                { productId: prodsPaoMel[8].id, bakeryId: bakPaoMel.id, quantity: 20, unitPrice: 4.50 }, // Pão de Mel
                { productId: prodsCafe[5].id,   bakeryId: bakCafe.id,   quantity: 20, unitPrice: 9.00 }, // Achocolatado
            ],
            dispatches: [
                { bakeryId: bakPaoMel.id, status: 'delivered', attempts: 1, responseStatus: 200 },
                { bakeryId: bakCafe.id,   status: 'delivered', attempts: 1, responseStatus: 200 },
            ],
        },
    ];

    for (const spec of orderSpecs) {
        const orderDate = pastDate(spec.daysAgo);
        const cutoff = cutoffFor(orderDate);
        const total = spec.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);

        const order = await prisma.order.create({
            data: {
                companyId: spec.companyId,
                status: spec.status,
                orderDate,
                cutoffAt: cutoff,
                placedVia: spec.placedVia,
                total: total.toFixed(2),
                items: {
                    create: spec.items.map((i) => ({
                        productId: i.productId,
                        bakeryId: i.bakeryId,
                        quantity: i.quantity,
                        unitPrice: i.unitPrice.toFixed(2),
                    })),
                },
            },
        });

        for (const d of spec.dispatches) {
            const lastAttemptAt = d.attempts > 0
                ? new Date(cutoff.getTime() + d.attempts * 5 * 60 * 1000)
                : null;

            await prisma.bakeryDispatch.create({
                data: {
                    orderId: order.id,
                    bakeryId: d.bakeryId,
                    status: d.status,
                    attempts: d.attempts,
                    lastAttemptAt,
                    lastResponseStatus: d.responseStatus,
                    lastResponseBody: d.responseStatus === 200
                        ? '{"ok":true}'
                        : d.responseStatus
                            ? '{"error":"Service unavailable"}'
                            : null,
                },
            });
        }
    }

    console.log(`  ✓ ${orderSpecs.length} pedidos históricos criados (30 dias)`);

    // ── Resumo ────────────────────────────────────────────────────────────────
    console.log('\n' + '═'.repeat(60));
    console.log('  CREDENCIAIS DE DEMO — Pão Nosso API');
    console.log('═'.repeat(60));

    console.log('\n📦  PADARIAS  (header: x-api-key)\n');
    console.log(`  Padaria Pão de Mel      ${BAK_PAO_MEL}`);
    console.log(`  Padaria Forno de Minas  ${BAK_FORNO}`);
    console.log(`  Confeitaria Doce Arte   ${BAK_DOCE}`);
    console.log(`  Padaria Central         ${BAK_CENTRAL}`);
    console.log(`  Café & Pão do Bairro    ${BAK_CAFE}`);

    console.log('\n👤  USUÁRIOS DE EMPRESA  (POST /v1/companies/login → JWT)\n');
    console.log(`  joao.silva@acme.com.br             Senha@123  (admin  — Acme Tecnologia)`);
    console.log(`  maria.santos@acme.com.br           Senha@123  (member — Acme Tecnologia)`);
    console.log(`  carlos.oliveira@startupxyz.com.br  Senha@123  (admin  — StartupXYZ)`);
    console.log(`  ana.lima@startupxyz.com.br         Senha@123  (member — StartupXYZ)`);
    console.log(`  pedro.costa@consultoriaabc.com.br  Senha@123  (admin  — Consultoria ABC)`);
    console.log(`  fernanda.rocha@consultoriaabc.com.br Senha@123 (member — Consultoria ABC)`);

    console.log('\n🤖  API KEYS DE MCP/BOT  (header: x-api-key)\n');
    console.log(`  ${CPK_ACME}   Acme Tecnologia`);
    console.log(`  ${CPK_STARTUP}   StartupXYZ`);
    console.log(`  ${CPK_CONSULT}   Consultoria ABC`);

    console.log('\n' + '═'.repeat(60));
    console.log('✅  Seed concluído com sucesso!\n');
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(() => prisma.$disconnect());
