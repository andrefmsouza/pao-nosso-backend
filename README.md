# Pão Nosso 🥐

**Pão Nosso** is a B2B daily breakfast ordering platform for companies. Bakeries self-register via a public API, publish their product catalog, and configure a webhook URL. Companies browse available bakeries and products, place daily breakfast orders on behalf of their employees, and the platform automatically dispatches each order to the relevant bakeries via webhook. Beyond the REST API, Pão Nosso exposes an **MCP (Model Context Protocol) server** that allows AI assistants (Claude Desktop, custom agents, automated bots) to browse the catalog, compare prices across bakeries, and place orders autonomously.

---

## Quick Start (Demo)

> Clone, start the database, run the seed and the API is ready to test — no manual configuration required.

```bash
# 1. Clone and install
git clone https://github.com/your-user/pao-nosso-backend
cd pao-nosso-backend
npm install

# 2. Configure environment (values already filled in for demo)
cp .env.example .env

# 3. Start PostgreSQL (requires Docker)
docker compose up -d

# 4. Create tables + populate with demo data
npm run db:setup

# 5. Start the API
npm run dev
# → API running at http://localhost:3000
```

> **Reset database:** `npm run db:reset` — drops all tables, recreates and re-seeds.
> **No Docker?** Point `POSTGRES_URL` in `.env` to an existing PostgreSQL 14+ instance and skip step 3.

### Demo credentials

All users share the same password: **`Senha@123`**

#### Bakeries — authenticate via `x-api-key` header

| Bakery | API Key |
|---|---|
| Padaria Pão de Mel | `bak_a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6` |
| Padaria Forno de Minas | `bak_b2c3d4e5f6b2c3d4e5f6b2c3d4e5f6b2c3d4e5f6b2c3d4e5` |
| Confeitaria Doce Arte | `bak_c3d4e5f6c3d4e5f6c3d4e5f6c3d4e5f6c3d4e5f6c3d4e5f6` |
| Padaria Central | `bak_d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6d4e5f6` |
| Café & Pão do Bairro | `bak_e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6e5f6` |

#### Company users — authenticate via `POST /v1/companies/login` → JWT Bearer token

| Email | Password | Role | Company |
|---|---|---|---|
| `joao.silva@acme.com.br` | `Senha@123` | admin | Acme Tecnologia Ltda |
| `maria.santos@acme.com.br` | `Senha@123` | member | Acme Tecnologia Ltda |
| `carlos.oliveira@startupxyz.com.br` | `Senha@123` | admin | StartupXYZ Soluções |
| `ana.lima@startupxyz.com.br` | `Senha@123` | member | StartupXYZ Soluções |
| `pedro.costa@consultoriaabc.com.br` | `Senha@123` | admin | Consultoria ABC Ltda |
| `fernanda.rocha@consultoriaabc.com.br` | `Senha@123` | member | Consultoria ABC Ltda |

#### MCP / Bot API Keys — authenticate via `x-api-key` header

| API Key | Company |
|---|---|
| `cpk_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1` | Acme Tecnologia Ltda |
| `cpk_b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2` | StartupXYZ Soluções |
| `cpk_c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3` | Consultoria ABC Ltda |

> **Note:** SQS (webhook dispatch) and email require AWS/SMTP configuration. All CRUD endpoints work without them — SQS failures are caught silently and do not block the API response.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Pão Nosso Platform                    │
│                                                         │
│   ┌─────────────┐    ┌──────────────┐    ┌──────────┐  │
│   │  Bakery API │    │  Company API │    │  MCP     │  │
│   │  (api_key)  │    │  (JWT)       │    │  Server  │  │
│   └──────┬──────┘    └──────┬───────┘    └────┬─────┘  │
│          │                  │                  │        │
│          └──────────────────┴──────────────────┘        │
│                             │                           │
│                    ┌────────▼────────┐                  │
│                    │   Core Service  │                  │
│                    │ Orders│Catalog  │                  │
│                    └────────┬────────┘                  │
│                             │                           │
│                    ┌────────▼────────┐                  │
│                    │  Webhook Queue  │                  │
│                    │  (retry logic)  │                  │
│                    └────────┬────────┘                  │
└─────────────────────────────┼───────────────────────────┘
                              │ webhook dispatch
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
         Padaria A       Padaria B       Padaria C
       (webhook_url)   (webhook_url)   (webhook_url)


MCP clients (Claude Desktop, bots, agents)
    │
    │  MCP protocol (stdio)
    ▼
MCP Server → calls internal models → triggers order flow above
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js + TypeScript |
| Framework | Express |
| Database | PostgreSQL + Prisma ORM |
| Auth | JWT (companies) + API Key (bakeries + MCP) |
| Queue | AWS SQS (FIFO) |
| Async jobs | Webhook dispatch, e-mail |
| MCP | `@modelcontextprotocol/sdk` |
| Notifications | Discord.js |
| Validation | Zod |
| Tests | Jest + Supertest |

---

## How Bakeries Integrate

Bakeries integrate **with the platform** (not the other way around):

1. Bakery calls `POST /v1/bakeries/register` and receives an `api_key`
2. Bakery uses `x-api-key` header to manage their product catalog via the API
3. Bakery registers a `webhook_url` on their profile
4. When an order is placed that includes their products, the platform dispatches a webhook to that URL
5. Bakery responds with `HTTP 200` to acknowledge receipt
6. Failed deliveries are retried with exponential backoff (3 attempts: immediate → 1 min → 5 min)

---

## Order Flow

```
Company (or AI agent via MCP) places order  ←── before daily cutoff (default: 09:00)
    │
    ▼
System validates availability and creates Order
    │
    ▼
Order split by bakery → one BakeryDispatch record per bakery involved
    │
    ▼
Webhook dispatcher job fires for each BakeryDispatch:
    ├── POST to bakery's webhook_url with HMAC-SHA256 signature
    ├── 200 response → dispatch.status = delivered
    └── error / timeout → retry queue (exponential backoff, max 3 attempts)
    │
    ▼
Order status updated automatically:
    all delivered → confirmed
    some failed   → partial
    all failed    → failed
```

---

## MCP Server

The MCP server (`src/mcp/server.ts`) connects AI assistants directly to the ordering platform. It authenticates with a `CompanyApiKey` and exposes 8 tools:

### Tools Reference

| Tool | Type | Description |
|---|---|---|
| `list_bakeries` | Read | List active bakeries with product count |
| `list_products` | Read | Browse products with filters (bakery, search, unit) |
| `compare_product` | Read | Find products by name across all bakeries, sorted by price |
| `get_order` | Read | Full order details including per-bakery dispatch status |
| `list_orders` | Read | Company order history with date/status filters |
| `get_today_order` | Read | Today's order or null (prevents duplicate orders) |
| `place_order` | Write | Place an order (validates cutoff, records `placed_via: mcp`) |
| `cancel_order` | Write | Cancel a pending order before cutoff |

### Claude Desktop Config

```json
{
  "mcpServers": {
    "pao-nosso": {
      "command": "node",
      "args": ["/path/to/pao_nosso_backend/dist/mcp/server.js"],
      "env": {
        "PAO_NOSSO_API_KEY": "cpk_your_company_api_key_here",
        "POSTGRES_URL": "postgresql://user:pass@host/pao_nosso",
        "SALT_PASSWORD": "your-salt",
        "ORDER_CUTOFF_HOUR": "9"
      }
    }
  }
}
```

### Automated Bot Example

```typescript
// Bot interno da empresa (roda às 08:30 todo dia útil)
const result = await claude.message({
  system:
    "Você gerencia pedidos de café da manhã da Acme Ltda. " +
    "Todo dia, peça 25 pães de queijo da padaria mais barata disponível. " +
    "Verifique se já existe um pedido para hoje antes de criar um novo.",
  tools: mcpClient.getTools(),
});
```

### Example Interaction

```
User: Compare o preço do pão de queijo entre as padarias e peça
      30 unidades da mais barata para amanhã.

Claude: [chama compare_product({ product_name: "pão de queijo" })]
        Encontrei 3 opções:
        1. Padaria Pão de Mel: R$ 3,20/un
        2. Confeitaria Dona Rosa: R$ 3,50/un
        3. Forno & Cia: R$ 3,80/un

        [chama place_order({ delivery_date: "2025-05-15", items: [{ product_id: "...", quantity: 30 }] })]

        Pedido #ffff0001 criado na Padaria Pão de Mel.
        Total: R$ 96,00. A padaria será notificada via webhook.
```

---

## Webhook Payload

Payload sent to bakeries when an order is placed:

```json
{
  "event": "order.placed",
  "timestamp": "2025-05-14T09:00:00Z",
  "order_id": "ffff0001-ffff-ffff-ffff-ffffffffffff",
  "placed_via": "mcp",
  "delivery_date": "2025-05-14",
  "company": {
    "id": "cccc0001-cccc-cccc-cccc-cccccccccccc",
    "name": "Acme Tecnologia Ltda"
  },
  "items": [
    {
      "product_id": "bbbb0001-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      "product_name": "Pão de Queijo",
      "quantity": 20,
      "unit_price": 3.50,
      "subtotal": 70.00
    }
  ],
  "total": 70.00
}
```

### HMAC Signature Verification

Every webhook request includes a `X-Pao-Nosso-Signature` header. Bakeries should verify it:

```typescript
import crypto from 'crypto';

function verifySignature(rawBody: string, secret: string, header: string): boolean {
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(header));
}
```

---

## API Overview

### Bakery API (authenticated with `x-api-key`)

| Method | Route | Description |
|---|---|---|
| `POST` | `/v1/bakeries/register` | Self-register → receive `api_key` |
| `GET` | `/v1/bakeries` | List active bakeries |
| `GET` | `/v1/bakeries/:id` | Bakery details |
| `PUT` | `/v1/bakeries/:id` | Update own profile |
| `POST` | `/v1/bakeries/:id/products` | Create product |
| `PUT` | `/v1/bakeries/:id/products/:id` | Update product |
| `DELETE` | `/v1/bakeries/:id/products/:id` | Deactivate product |

### Company API (authenticated with JWT)

| Method | Route | Description |
|---|---|---|
| `POST` | `/v1/companies/register` | Self-register → receive JWT |
| `POST` | `/v1/companies/login` | Login → JWT |
| `GET` | `/v1/companies/me` | Logged-in user info |
| `POST` | `/v1/companies/:id/api-keys` | Create API key (for MCP) |
| `GET` | `/v1/companies/:id/api-keys` | List API keys |
| `DELETE` | `/v1/companies/:id/api-keys/:keyId` | Revoke API key |
| `POST` | `/v1/orders` | Place order |
| `GET` | `/v1/orders` | List orders |
| `GET` | `/v1/orders/today` | Today's order |
| `GET` | `/v1/orders/:id` | Order details |
| `DELETE` | `/v1/orders/:id` | Cancel order |

### Public API

| Method | Route | Description |
|---|---|---|
| `GET` | `/v1/products` | Browse all products |
| `GET` | `/v1/products/compare?name=...` | Compare prices across bakeries |
| `GET` | `/v1/products/:id` | Product details |

---

## Retry & Failure Handling

The webhook dispatcher uses exponential backoff managed by the SQS queue:

| Attempt | Delay | On failure |
|---|---|---|
| 1st | Immediate | Retry |
| 2nd | 1 minute | Retry |
| 3rd | 5 minutes | Mark as `failed`, notify Discord |

When a bakery dispatch fails permanently, the order status is updated to:
- `partial` — if at least one bakery received the order
- `failed` — if all bakeries failed

---

## Local Development

> See the **[Quick Start](#quick-start-demo)** section at the top for the fastest path. The steps below cover the full setup.

### 1. Clone and install

```bash
git clone https://github.com/your-user/pao-nosso-backend
cd pao-nosso-backend
npm install
```

### 2. Configure environment

Copy `.env.example` — all demo values are already filled in (Docker PostgreSQL, dummy AWS/email):
```bash
cp .env.example .env
```

To use a local PostgreSQL instead of Docker, update only `POSTGRES_URL` in `.env`.

### 3. Start the database

```bash
docker compose up -d
```

Or point `POSTGRES_URL` in `.env` to an existing PostgreSQL 14+ instance.

### 4. Create tables and seed demo data

```bash
npm run db:setup        # prisma db push + prisma db seed
```

To reset and re-seed at any time:
```bash
npm run db:reset
```

### 5. Run the API

```bash
npm run dev
# → http://localhost:3000
```

### 6. Run the MCP server (separate terminal)

```bash
npm run build
node dist/mcp/server.js
```

### 7. Run tests

```bash
npm test
npm run test:coverage
```

### Cron Jobs

The queue is processed by hitting two endpoints (e.g., via a cron service):

```
GET /cron-jobs?token=YOUR_CRON_SECRET              # processes main queue
GET /cron-jobs-contingency?token=YOUR_CRON_SECRET  # retries failed jobs
```
