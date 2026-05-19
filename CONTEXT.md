# Pão Nosso — Contexto do Projeto para IA

> Cole este arquivo no início de qualquer conversa para dar contexto completo ao assistente.
> O assistente conseguirá criar seeds, testes, frontend, scripts, collections Postman, etc.

---

## 1. O que é este projeto

**Pão Nosso** é uma API REST + MCP Server em Node.js/TypeScript para gerenciar pedidos diários de café da manhã entre **empresas** (compradoras) e **padarias** (fornecedoras).

### Atores do sistema

| Ator | Autenticação | Papel |
|---|---|---|
| **Padaria** | `x-api-key` (header) | Gerencia catálogo de produtos, recebe webhooks de pedidos |
| **Usuário de empresa** | JWT (Bearer token) | Faz pedidos, gerencia API keys |
| **MCP client / bot** | `x-api-key` (CompanyApiKey) | Agente de IA que faz pedidos autonomamente |
| **Admin** | JWT com `role: admin` | Gerencia o sistema |

---

## 2. Stack técnica

- **Runtime:** Node.js + TypeScript
- **Framework:** Express 4
- **Banco:** PostgreSQL + Prisma ORM
- **Fila:** AWS SQS FIFO
- **Auth:** JWT (empresas) + API Key (padarias e bots)
- **Validação:** Zod
- **Testes:** Jest + Supertest
- **MCP:** `@modelcontextprotocol/sdk` (Claude Desktop / agentes)
- **Notificações:** Discord.js
- **Base URL da API:** `/v1/`

---

## 3. Modelos de dados (Prisma Schema)

```prisma
model Bakery {
  id            String   -- UUID
  name          String
  cnpj          String   -- 14 dígitos, único
  email         String   -- único
  apiKey        String   -- "bak_" + 48 hex chars, único
  webhookUrl    String?  -- URL que recebe os pedidos
  webhookSecret String   -- segredo para assinar o webhook (HMAC-SHA256)
  active        Boolean
  createdAt     DateTime
}

model Product {
  id          String
  bakeryId    String   -- FK Bakery
  name        String
  description String?
  price       Decimal  -- preço único para todos (sem tabelas de preço)
  unit        Enum     -- "un" | "kg" | "slice"
  photoUrl    String?
  active      Boolean
  createdAt   DateTime
}

model Company {
  id        String
  name      String
  cnpj      String   -- único
  email     String   -- único
  active    Boolean
  createdAt DateTime
}

model CompanyUser {
  id        String
  companyId String   -- FK Company
  name      String
  email     String   -- único
  password  String   -- hash SHA-512 com SALT_PASSWORD
  role      Enum     -- "admin" | "member"
  active    Boolean
  createdAt DateTime
}

model CompanyApiKey {
  id         String
  companyId  String    -- FK Company
  label      String    -- nome descritivo (ex: "Bot matinal")
  keyHash    String    -- HMAC-SHA256 da chave raw, único
  active     Boolean
  createdAt  DateTime
  lastUsedAt DateTime?
  -- A chave raw ("cpk_...") é retornada apenas no momento da criação
}

model Order {
  id        String
  companyId String      -- FK Company
  status    Enum        -- "pending" | "confirmed" | "partial" | "failed" | "cancelled"
  orderDate Date        -- data de entrega (somente data, sem hora)
  cutoffAt  DateTime    -- horário limite para cancelamento (padrão: 09:00 do orderDate)
  placedVia Enum        -- "api" | "mcp"
  total     Decimal
  active    Boolean
  createdAt DateTime
}

model OrderItem {
  id        String
  orderId   String   -- FK Order
  productId String   -- FK Product
  bakeryId  String   -- FK Bakery (desnormalizado para facilitar queries)
  quantity  Int
  unitPrice Decimal  -- preço no momento do pedido
}

model BakeryDispatch {
  id                 String
  orderId            String         -- FK Order
  bakeryId           String         -- FK Bakery
  status             Enum           -- "pending" | "delivered" | "failed"
  attempts           Int            -- contador de tentativas de entrega do webhook
  lastAttemptAt      DateTime?
  nextAttemptAt      DateTime?
  webhookPayload     Json?          -- payload enviado para a padaria
  lastResponseStatus Int?           -- HTTP status da última tentativa
  lastResponseBody   String?        -- corpo da resposta (truncado em 500 chars)
  createdAt          DateTime
}
```

---

## 4. Todos os endpoints da API

### Convenção de resposta

```json
// Sucesso
{ "status": true, "data": { ... } }

// Lista paginada
{ "status": true, "data": [...], "page": 1, "totalPages": 5, "total": 48 }

// Erro
{ "status": false, "error": "mensagem do erro" }
```

---

### 4.1 Padarias (Bakery API)

#### `POST /v1/bakeries/register` — público
Padaria se auto-cadastra. Retorna `api_key` (exibida apenas 1x).

**Request:**
```json
{
  "name": "Padaria Pão de Mel",
  "cnpj": "12345678000100",
  "email": "contato@paoDemel.com",
  "webhookUrl": "https://paoDemel.com/webhook"
}
```
**Response 201:**
```json
{
  "status": true,
  "data": {
    "id": "uuid",
    "name": "Padaria Pão de Mel",
    "email": "contato@paoDemel.com",
    "apiKey": "bak_a1b2c3..."
  }
}
```

---

#### `GET /v1/bakeries` — público
Lista padarias ativas. Query params: `page`, `pageSize`, `name`.

**Response 200:**
```json
{
  "status": true,
  "data": [
    { "id": "uuid", "name": "Padaria Pão de Mel", "email": "...", "productCount": 12 }
  ],
  "page": 1, "totalPages": 3, "total": 28
}
```

---

#### `GET /v1/bakeries/:id` — público
Detalhes de uma padaria.

---

#### `PUT /v1/bakeries/:id` — `x-api-key` (padaria)
Padaria atualiza o próprio perfil. Campos aceitos: `name`, `email`, `webhookUrl`.

**Request:**
```json
{ "webhookUrl": "https://nova-url.com/webhook" }
```

---

#### `DELETE /v1/bakeries/:id` — JWT admin
Desativa padaria (soft delete, `active: false`).

---

### 4.2 Produtos

#### `GET /v1/products` — público
Lista todos os produtos ativos. Query params: `page`, `pageSize`, `bakeryId`, `search`, `unit`.

**Response 200:**
```json
{
  "status": true,
  "data": [
    {
      "id": "uuid",
      "name": "Pão de Queijo",
      "description": "Pão de queijo mineiro",
      "price": "3.50",
      "unit": "un",
      "bakery": { "id": "uuid", "name": "Padaria Pão de Mel" }
    }
  ],
  "page": 1, "totalPages": 2, "total": 15
}
```

---

#### `GET /v1/products/compare?name=pão+de+queijo` — público
Busca produtos por nome em todas as padarias, retorna ordenado por preço crescente.

**Response 200:**
```json
{
  "status": true,
  "data": [
    { "productId": "uuid", "productName": "Pão de Queijo", "bakeryId": "uuid", "bakeryName": "Padaria A", "price": "3.20", "unit": "un" },
    { "productId": "uuid", "productName": "Pão de Queijo", "bakeryId": "uuid", "bakeryName": "Padaria B", "price": "3.50", "unit": "un" }
  ]
}
```

---

#### `GET /v1/products/:id` — público
Detalhes de um produto.

---

#### `POST /v1/bakeries/:bakeryId/products` — `x-api-key` (padaria)
Padaria cria produto no próprio catálogo.

**Request:**
```json
{
  "name": "Croissant de Presunto",
  "description": "Croissant folhado com presunto e queijo",
  "price": 8.90,
  "unit": "un",
  "photoUrl": "https://cdn.paoDemel.com/croissant.jpg"
}
```
**Response 201:** `{ "status": true, "data": { "id": "uuid", "name": "...", "price": "8.90", "unit": "un" } }`

---

#### `PUT /v1/bakeries/:bakeryId/products/:id` — `x-api-key` (padaria)
Atualiza produto. Todos os campos são opcionais.

---

#### `DELETE /v1/bakeries/:bakeryId/products/:id` — `x-api-key` (padaria)
Desativa produto (soft delete).

---

### 4.3 Empresas e Autenticação

#### `POST /v1/companies/register` — público
Empresa se auto-cadastra. Cria `Company` + `CompanyUser (admin)` em uma transaction. Enfileira e-mail de boas-vindas.

**Request:**
```json
{
  "companyName": "Acme Tecnologia",
  "cnpj": "98765432000100",
  "email": "admin@acme.com",
  "userName": "João Silva",
  "password": "Senha@123",
  "confirmPassword": "Senha@123"
}
```
**Response 201:**
```json
{ "status": true, "data": { "token": "eyJ...", "companyId": "uuid" } }
```

---

#### `POST /v1/companies/login` — público
**Request:** `{ "email": "admin@acme.com", "password": "Senha@123" }`
**Response 200:** `{ "status": true, "data": { "token": "eyJ..." } }`

**JWT payload:**
```json
{ "id": "user-uuid", "email": "admin@acme.com", "role": "admin", "companyId": "company-uuid" }
```

---

#### `GET /v1/companies/me` — JWT
**Response 200:**
```json
{
  "status": true,
  "data": {
    "id": "uuid", "name": "João Silva", "email": "admin@acme.com", "role": "admin",
    "company": { "id": "uuid", "name": "Acme Tecnologia", "cnpj": "98765432000100" }
  }
}
```

---

### 4.4 API Keys (para MCP / bots)

#### `POST /v1/companies/:companyId/api-keys` — JWT admin
Gera nova CompanyApiKey. A chave raw é retornada **apenas uma vez**.

**Request:** `{ "label": "Bot matinal" }`
**Response 201:**
```json
{ "status": true, "data": { "key": "cpk_a1b2c3...", "label": "Bot matinal" } }
```

---

#### `GET /v1/companies/:companyId/api-keys` — JWT admin
Lista keys ativas (sem expor o hash).

**Response 200:**
```json
{
  "status": true,
  "data": [
    { "id": "uuid", "label": "Bot matinal", "createdAt": "2025-01-01", "lastUsedAt": "2025-05-14" }
  ]
}
```

---

#### `DELETE /v1/companies/:companyId/api-keys/:id` — JWT admin
Revoga uma API key (soft delete).

---

### 4.5 Pedidos

> Endpoints de pedido aceitam **JWT** (usuário logado) ou **CompanyApiKey** (bots/MCP).
> Ao usar CompanyApiKey, passe via header `x-api-key`.

#### `POST /v1/orders` — JWT ou x-api-key
Cria pedido. Valida horário de corte (padrão `ORDER_CUTOFF_HOUR=9`). Cria `Order` + `OrderItem[]` + `BakeryDispatch[]` por padaria. Enfileira jobs de webhook.

**Request:**
```json
{
  "deliveryDate": "2025-05-20",
  "items": [
    { "productId": "uuid-produto-1", "quantity": 30 },
    { "productId": "uuid-produto-2", "quantity": 10 }
  ]
}
```
**Response 201:**
```json
{
  "status": true,
  "data": {
    "id": "uuid", "status": "pending", "orderDate": "2025-05-20",
    "total": "114.00", "placedVia": "api"
  }
}
```

**Erros comuns:**
- `400` — após o horário de corte
- `400` — produto inativo ou inexistente
- `400` — lista de itens vazia

---

#### `GET /v1/orders` — JWT ou x-api-key
Query params: `page`, `pageSize`, `status`, `dateFrom` (YYYY-MM-DD), `dateTo`.

---

#### `GET /v1/orders/today` — JWT ou x-api-key
Retorna o pedido de hoje ou `null`. Use antes de `POST /v1/orders` para evitar duplicatas.

---

#### `GET /v1/orders/:id` — JWT ou x-api-key
Retorna pedido com itens e status dos dispatches por padaria.

**Response 200:**
```json
{
  "status": true,
  "data": {
    "id": "uuid",
    "status": "confirmed",
    "orderDate": "2025-05-20",
    "cutoffAt": "2025-05-20T09:00:00.000Z",
    "placedVia": "api",
    "total": "114.00",
    "items": [
      {
        "quantity": 30,
        "unitPrice": "3.20",
        "product": { "id": "uuid", "name": "Pão de Queijo", "unit": "un" },
        "bakery": { "id": "uuid", "name": "Padaria Pão de Mel" }
      }
    ],
    "dispatches": [
      {
        "bakeryId": "uuid",
        "status": "delivered",
        "attempts": 1,
        "lastAttemptAt": "2025-05-20T08:00:05.000Z",
        "lastResponseStatus": 200
      }
    ]
  }
}
```

---

#### `DELETE /v1/orders/:id` — JWT ou x-api-key
Cancela pedido. Só permite se `status === "pending"` e antes do `cutoffAt`.

---

## 5. Regras de negócio importantes

### Corte diário de pedidos
- Definido por `ORDER_CUTOFF_HOUR` (default: `9` = 09:00)
- `POST /v1/orders` com `deliveryDate` = hoje e horário atual >= corte → `400`
- `DELETE /v1/orders/:id` após `cutoffAt` → `400`

### Webhook para padarias
- Um `BakeryDispatch` por padaria por pedido
- Payload assinado com `HMAC-SHA256` usando o `webhookSecret` da padaria
- Header enviado: `X-Pao-Nosso-Signature: sha256=<hash>`
- Backoff: imediato → 1min → 5min → falha definitiva após 3 tentativas

### Status do pedido (atualizado automaticamente pelo dispatcher)
| Situação | Status do pedido |
|---|---|
| Todos os dispatches entregues | `confirmed` |
| Alguns entregues, alguns falharam | `partial` |
| Todos os dispatches falharam | `failed` |
| Empresa cancelou | `cancelled` |

### API keys de padaria
- Gerada no cadastro: `bak_` + 48 chars hex
- Enviada no header `x-api-key`
- Middleware verifica no banco via `prisma.bakery.findFirst({ where: { apiKey } })`

### CompanyApiKey (para MCP/bots)
- Gerada sob demanda: `cpk_` + 48 chars hex
- Retornada **apenas 1x** na criação — nunca armazenada em plain text
- Armazena apenas `keyHash = HMAC-SHA256(rawKey, SALT_PASSWORD)`
- Middleware verifica: recalcula hash e busca no banco

---

## 6. Payload completo do webhook

```json
{
  "event": "order.placed",
  "timestamp": "2025-05-20T08:00:00.000Z",
  "order_id": "ffff0001-ffff-ffff-ffff-ffffffffffff",
  "placed_via": "api",
  "delivery_date": "2025-05-20",
  "company": {
    "id": "cccc0001-cccc-cccc-cccc-cccccccccccc",
    "name": "Acme Tecnologia"
  },
  "items": [
    {
      "product_id": "bbbb0001-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      "product_name": "Pão de Queijo",
      "quantity": 30,
      "unit_price": 3.20,
      "subtotal": 96.00
    }
  ],
  "total": 96.00
}
```

---

## 7. MCP Server — 8 tools

O MCP server (`src/mcp/server.ts`) autentica via `PAO_NOSSO_API_KEY` (CompanyApiKey). Acessa o banco Prisma diretamente para leituras e usa os models para escritas.

| Tool | Input | Retorna |
|---|---|---|
| `list_bakeries` | — | `[{ bakery_id, name, product_count }]` |
| `list_products` | `bakery_id?`, `search?`, `unit?` | `[{ product_id, name, bakery_name, price, unit }]` |
| `compare_product` | `product_name` | `[{ rank, product_id, bakery_name, price, unit }]` ordenado por preço |
| `get_order` | `order_id` | pedido completo com itens e dispatches |
| `list_orders` | `date_from?`, `date_to?`, `status?` | lista de pedidos |
| `get_today_order` | — | pedido de hoje ou null |
| `place_order` | `delivery_date`, `items[]` | pedido criado (`placed_via: mcp`) |
| `cancel_order` | `order_id` | confirmação |

---

## 8. Jobs da fila (AWS SQS)

| Job key | Disparo | O que faz |
|---|---|---|
| `RegistrationMail` | POST /companies/register | Envia e-mail de boas-vindas via Nodemailer |
| `DispatchWebhook` | POST /orders | Envia webhook para cada padaria do pedido |

**Estrutura da mensagem SQS:**
```json
{ "key": "DispatchWebhook", "data": { "orderId": "uuid", "bakeryId": "uuid" }, "attemptCount": 1 }
```

**Cron endpoints (protegidos por `CRON_SECRET`):**
```
GET /cron-jobs?token=...             -- processa fila principal (até 5 mensagens)
GET /cron-jobs-contingency?token=... -- move mensagens com falha de volta para a fila
```

---

## 9. Convenções de código

### Estrutura de pastas
```
src/
├── adapter/        -- ExpressAdapter (unifica req/res/locals em um objeto flat)
├── config/         -- prisma, discord, mail, nodemailer
├── controllers/    -- recebe dados flat, chama model, retorna { status, json }
├── middlewares/    -- auth.ts (4 guards), errorHandler.ts
├── models/         -- lógica de negócio + Prisma (static methods)
├── routes/         -- Express Router, aplica middlewares e ExpressAdapter
├── queues/         -- sqs.ts + jobs/
├── utils/          -- AppError, handleController, hmac
├── validators/     -- schemas Zod
└── mcp/            -- MCP server standalone
```

### Padrão controller
```typescript
static async create(data: any) {
    return handleController(async () => {
        const result = await SomeModel.create(data);
        return { status: 201, json: { status: true, data: result } };
    });
}
```

### Padrão model
```typescript
static async create(data: any): Promise<any> {
    const validated = schema.parse(data);      // Zod valida e lança se inválido
    const existing = await prisma.X.findFirst(...);
    if (existing) throw { status: 400, message: 'Já existe.' };
    const record = await prisma.X.create({ data: validated });
    return record;
}
```

### Erros
- `throw { status: 400, message: '...' }` nos models → `handleController` converte para `AppError`
- `AppError` → `errorHandler` → `{ status: false, error: '...' }`

---

## 10. Variáveis de ambiente

```env
POSTGRES_URL=postgresql://user:password@localhost:5432/pao_nosso
JWT_SECRET_KEY=segredo-jwt
SALT_PASSWORD=segredo-hash-senha-e-api-keys
PORT=3000
NODE_ENV=development
CRON_SECRET=segredo-cron
AWS_REGION=sa-east-1
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
AWS_QUEUE_URL=https://sqs.../pao-nosso.fifo
AWS_QUEUE_CONTINGENCY_URL=https://sqs.../pao-nosso-contingency.fifo
MAIL_HOST=smtp.example.com
MAIL_PORT=587
MAIL_USER=noreply@paonosso.com
MAIL_PASS=...
MAIL_FROM="Pão Nosso <noreply@paonosso.com>"
DISCORD_TOKEN=...
DISCORD_CHANNEL_JOBS=channel-id
ORDER_CUTOFF_HOUR=9
PAO_NOSSO_API_KEY=cpk_...   # usado pelo MCP server
```

---

## 11. Sugestões de o que construir com este contexto

### Seeds / dados fake
- 5 padarias com nomes e CNPJs brasileiros reais
- 8–12 produtos por padaria com preços realistas
- 3 empresas compradoras
- Histórico de pedidos dos últimos 30 dias

### Testes adicionais
- Teste do `DispatchWebhook` job (mock axios, verificar retry e HMAC)
- Teste de `Products.compare()` com 3 padarias e preços diferentes
- Teste do guard `Auth.bakery` com api_key inválida
- Teste de cancelamento após corte (400)

### Frontend (sugestão: Next.js + Tailwind)
- **Área pública:** listagem de padarias + catálogo de produtos + comparador de preços
- **Área da empresa:** login, dashboard de pedidos, criar pedido, ver status por padaria
- **Área da padaria:** login, gerenciar catálogo, ver pedidos recebidos

### Outros
- Collection Postman/Insomnia com todos os endpoints e exemplos
- Script de seed com `prisma db seed`
- CLI para padarias (gerenciar catálogo via terminal)
- Dashboard de monitoramento de dispatches (tabela de BakeryDispatch com status)
