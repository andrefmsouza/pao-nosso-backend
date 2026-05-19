export const ID = {
    bakery:    'aaaa0001-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    bakery2:   'aaaa0002-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    product:   'bbbb0001-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    product2:  'bbbb0002-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    company:   'cccc0001-cccc-cccc-cccc-cccccccccccc',
    user:      'dddd0001-dddd-dddd-dddd-dddddddddddd',
    apiKey:    'eeee0001-eeee-eeee-eeee-eeeeeeeeeeee',
    order:     'ffff0001-ffff-ffff-ffff-ffffffffffff',
    dispatch:  'gggg0001-gggg-gggg-gggg-gggggggggggg',
};

export const makeBakery = (overrides: Record<string, any> = {}) => ({
    id:            ID.bakery,
    name:          'Padaria Pão de Mel',
    cnpj:          '12345678000100',
    email:         'contato@paoDemel.com',
    apiKey:        'bak_testapikey123',
    webhookUrl:    'https://padaria.example.com/webhook',
    webhookSecret: 'secret123',
    active:        true,
    createdAt:     new Date('2024-01-01'),
    _count:        { products: 3 },
    ...overrides,
});

export const makeProduct = (overrides: Record<string, any> = {}) => ({
    id:          ID.product,
    bakeryId:    ID.bakery,
    name:        'Pão de Queijo',
    description: 'Pão de queijo mineiro',
    price:       '3.50',
    unit:        'un',
    photoUrl:    null,
    active:      true,
    createdAt:   new Date('2024-01-01'),
    bakery:      { id: ID.bakery, name: 'Padaria Pão de Mel' },
    ...overrides,
});

export const makeCompany = (overrides: Record<string, any> = {}) => ({
    id:        ID.company,
    name:      'Acme Tecnologia',
    cnpj:      '98765432000100',
    email:     'contato@acme.com',
    active:    true,
    createdAt: new Date('2024-01-01'),
    ...overrides,
});

export const makeCompanyUser = (overrides: Record<string, any> = {}) => ({
    id:        ID.user,
    companyId: ID.company,
    name:      'João Admin',
    email:     'joao@acme.com',
    password:  'hashed_password',
    role:      'admin',
    active:    true,
    createdAt: new Date('2024-01-01'),
    company:   { id: ID.company, name: 'Acme Tecnologia', cnpj: '98765432000100' },
    ...overrides,
});

export const makeOrder = (overrides: Record<string, any> = {}) => ({
    id:        ID.order,
    companyId: ID.company,
    status:    'pending',
    orderDate: new Date('2025-05-20'),
    cutoffAt:  new Date('2025-05-20T09:00:00'),
    placedVia: 'api',
    total:     '105.00',
    active:    true,
    createdAt: new Date('2025-05-20T08:00:00'),
    items:     [],
    dispatches: [],
    ...overrides,
});

export const makePlaceOrderPayload = (overrides: Record<string, any> = {}) => ({
    deliveryDate: '2025-05-20',
    items: [{ productId: ID.product, quantity: 30 }],
    ...overrides,
});

export const makeBakeryRegisterPayload = (overrides: Record<string, any> = {}) => ({
    name:       'Nova Padaria',
    cnpj:       '11222333000181',
    email:      'nova@padaria.com',
    webhookUrl: 'https://nova.padaria.com/webhook',
    ...overrides,
});

export const makeCompanyRegisterPayload = (overrides: Record<string, any> = {}) => ({
    companyName:     'Nova Empresa',
    cnpj:            '11222333000181',
    email:           'admin@novaempresa.com',
    userName:        'Admin Nova',
    password:        'Senha@123',
    confirmPassword: 'Senha@123',
    ...overrides,
});
