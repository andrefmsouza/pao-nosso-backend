# Pão Nosso

[![CI](https://github.com/andrefmsouza/pao-nosso-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/andrefmsouza/pao-nosso-backend/actions/workflows/ci.yml)

B2B breakfast ordering API. Companies order breakfast for their teams from local bakeries, through a REST API or by letting an AI agent do it over MCP. Bakeries publish their catalog through the API and receive each order as a signed webhook.

Built with Node.js, TypeScript, Express 5, PostgreSQL and Prisma.

## Highlights

- **Remote MCP server.** Claude, or any MCP client, connects to `/mcp` with a company API key, compares prices across bakeries and places the order. Tools carry MCP annotations (read-only, destructive) and business errors come back as tool errors the agent can read and recover from.
- **Guardrails for AI agents.** Each API key can have a spending cap per order, `place_order` is idempotent, and agents are told to treat text written by bakeries as data, not instructions.
- **Webhooks that are not lost.** An order and the webhooks it triggers are saved in the same transaction (transactional outbox). A separate worker delivers them, claiming rows with `FOR UPDATE SKIP LOCKED`, retrying with exponential backoff and jitter, and picking up deliveries left behind by a crashed worker.
- **Signed webhooks.** HMAC-SHA256 over a timestamp and the raw body, so bakeries can check authenticity and reject replays.
- **SSRF protection.** Bakeries choose their webhook URLs, so the server only calls public https addresses. DNS is checked when the URL is saved and again when connecting, which also stops DNS rebinding.
- **Idempotent ordering.** Retrying `POST /v1/orders` with the same `Idempotency-Key` returns the original order instead of creating a second one.
- **Money and time zones.** Prices use decimal arithmetic and travel as strings (`"12.50"`). The daily cutoff is computed in `America/Sao_Paulo`, whatever the server time zone.
- **Sessions you can end.** Every JWT carries a version checked against the database, so logout, a password change or deactivating a user cuts access at once, and role changes apply on the next request.
- **API keys with a lifecycle.** Keys are stored as HMAC hashes and shown only once, expire (365 days by default), need the user's password to be created (a stolen JWT is not enough to mint one) and can never manage the account, the team or other keys.
- **Rate limits that hold across instances.** Per IP for anonymous traffic, per key for integrations (whatever the IP), and per IP for invalid keys, with counters in PostgreSQL. Login, sign-up and password checks have a stricter limit.
- **Security basics covered.** scrypt password hashing with a per-user salt, JWT pinned to HS256, Helmet headers, `Cache-Control: no-store` on API responses, validation with Zod, errors in RFC 9457 format with a request id, CNPJ check digits (including the alphanumeric format adopted in 2026).
- **Tested against a real database.** Unit tests plus integration tests on PostgreSQL that cover authorization rules, sessions, retries, idempotency, rate limits and the MCP tools. GitHub Actions runs them, with lint, type checks, the build and `npm audit`, on every push.

## How it works

```mermaid
flowchart LR
    agent["AI agent<br/>(Claude or another MCP client)"] -- "MCP over HTTP<br/>company API key" --> api
    company["Company app"] -- "REST + JWT" --> api
    bakery["Bakery system"] -- "REST + bakery API key" --> api
    api["API<br/>(Express)"] -- "order + outbox rows<br/>in one transaction" --> db[("PostgreSQL")]
    worker["Webhook worker"] -- "claims due rows<br/>(SKIP LOCKED)" --> db
    worker -- "signed POST,<br/>retries with backoff" --> hook["Bakery webhook"]
```

1. A company places an order, by REST or through an agent using the MCP tools.
2. The API validates the cutoff, prices and spending cap, then saves the order, its items and one outbox row per bakery in a single transaction.
3. The worker delivers each row as a signed `order.placed` webhook. Each bakery only sees its own items.
4. The order becomes `confirmed` when every bakery received it, `partial` or `failed` otherwise. Cancelling before the cutoff sends `order.cancelled` to the bakeries that already had the order.

## Quick start

Requirements: Node.js 22+ and Docker (or PostgreSQL 14+).

```bash
git clone https://github.com/andrefmsouza/pao-nosso-backend.git
cd pao-nosso-backend
npm install
cp .env.example .env
docker compose up -d
npm run db:setup
npm run dev
```

`npm run dev` starts three processes:

| Process  | What it does                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------ |
| `api`    | REST API and MCP server on http://localhost:3000                                                 |
| `worker` | Delivers webhooks from the outbox                                                                |
| `bakery` | Demo receiver on :4000 that plays the seeded bakeries, verifies each signature and prints orders |

"Padaria Central" answers `503` to the first two attempts on purpose, so you can watch the retries in the logs.

### Demo accounts

All demo users log in with the password `demo-password-123`.

| Who                           | Credential                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| Acme admin                    | `joao@acme.example`                                                                  |
| Acme member                   | `maria@acme.example`                                                                 |
| StartupXYZ admin              | `carlos@startupxyz.example`                                                          |
| Acme agent key (cap R$ 500)   | `cpk_demo_acme_00000000000000000000000000000000000`                                  |
| StartupXYZ agent key (no cap) | `cpk_demo_startupxyz_000000000000000000000000000000`                                 |
| Bakery keys                   | `bak_demo_pao_de_mel_…` and the others in [prisma/demo-data.ts](prisma/demo-data.ts) |

These values are public. Never reuse them outside a local demo.

## Try it with Claude

With [Claude Code](https://docs.claude.com/en/docs/claude-code):

```bash
claude mcp add --transport http pao-nosso http://localhost:3000/mcp --header "X-API-Key: cpk_demo_acme_00000000000000000000000000000000000"
```

Then ask something like:

> Compare the price of pão de queijo across the bakeries and order 30 from the cheapest one for tomorrow's breakfast.

Clients that only speak stdio, such as Claude Desktop with a local config, can connect through [mcp-remote](https://www.npmjs.com/package/mcp-remote):

```json
{
  "mcpServers": {
    "pao-nosso": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer cpk_demo_acme_00000000000000000000000000000000000" }
    }
  }
}
```

### MCP tools

| Tool                 | What it does                                                                |
| -------------------- | --------------------------------------------------------------------------- |
| `get_ordering_rules` | Today's date, cutoff, valid delivery dates and the spending cap of this key |
| `list_bakeries`      | Active bakeries and how many products each one has                          |
| `search_products`    | Search the catalog by name, bakery or unit                                  |
| `compare_prices`     | The same product across bakeries, cheapest first                            |
| `place_order`        | Order for a delivery date. Accepts an idempotency key                       |
| `list_orders`        | Order history with filters                                                  |
| `get_order`          | Order details, including webhook status per bakery                          |
| `get_todays_orders`  | Orders for delivery today                                                   |
| `cancel_order`       | Cancel before the cutoff and notify the bakeries                            |

The MCP server is stateless (Streamable HTTP): each request creates a server bound to the company that owns the API key. Agents never get database credentials, and revoking the key cuts access immediately.

## REST API

All routes are under `/v1`. Successful responses wrap the result in `data` (lists also return `meta` with pagination). Errors use [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) problem details with a stable `code`:

```json
{
  "type": "about:blank",
  "title": "Unprocessable Entity",
  "status": 422,
  "code": "cutoff_passed",
  "detail": "Orders for 2026-11-03 closed at 09:00 (America/Sao_Paulo)."
}
```

| Method                  | Route                                                 | Who                 | Purpose                                                        |
| ----------------------- | ----------------------------------------------------- | ------------------- | -------------------------------------------------------------- |
| `POST`                  | `/companies`                                          | Public              | Sign up a company and its admin user                           |
| `POST`                  | `/auth/login`                                         | Public              | Log in, returns a JWT                                          |
| `POST`                  | `/auth/logout`                                        | Company user        | Sign out everywhere (revokes every token of the user)          |
| `GET`                   | `/me`                                                 | Company user        | Current user and company                                       |
| `POST`                  | `/me/password`                                        | Company user        | Change password (needs the current one), returns a new token   |
| `GET` `POST` `PATCH`    | `/users`, `/users/:id`                                | Company admin       | Team: add members, change roles, deactivate                    |
| `POST` `GET` `DELETE`   | `/api-keys`, `/api-keys/:id`                          | Company admin       | Create (needs the password), list and revoke agent API keys    |
| `POST`                  | `/orders`                                             | Company user or key | Place an order (`Idempotency-Key` optional)                    |
| `GET`                   | `/orders`, `/orders/:id`                              | Company user or key | Order history and details                                      |
| `GET`                   | `/orders/today`, `/orders/rules`                      | Company user or key | Today's orders, ordering rules                                 |
| `POST`                  | `/orders/:id/cancel`                                  | Company user or key | Cancel before the cutoff                                       |
| `GET`                   | `/products`, `/products/:id`                          | Public              | Catalog                                                        |
| `GET`                   | `/products/compare?name=`                             | Public              | Compare a product across bakeries                              |
| `GET`                   | `/bakeries`, `/bakeries/:id`                          | Public              | Bakeries (no contact or webhook details)                       |
| `POST`                  | `/bakeries`                                           | Public              | Register a bakery, returns its API key and webhook secret once |
| `GET` `PATCH` `DELETE`  | `/bakeries/me`                                        | Bakery              | Profile, webhook URL, deactivation                             |
| `POST`                  | `/bakeries/me/api-key`, `/bakeries/me/webhook-secret` | Bakery              | Rotate credentials                                             |
| `POST` `PATCH` `DELETE` | `/bakeries/me/products[/:id]`                         | Bakery              | Manage the catalog                                             |
| `GET`                   | `/bakeries/me/orders`                                 | Bakery              | Orders with this bakery's items (fallback to webhooks)         |
| `GET`                   | `/bakeries/me/webhook-deliveries`                     | Bakery              | Delivery history, with the error of each failed attempt        |
| `POST`                  | `/bakeries/me/webhook-deliveries/:id/retry`           | Bakery              | Send a failed delivery again, after fixing the endpoint        |

Company routes accept a JWT (`Authorization: Bearer <token>`) or a company API key (`X-API-Key: cpk_…`). Account, team and key management only accept a JWT. Bakery routes take `X-API-Key: bak_…`. Every response carries `X-Request-Id`, and rate-limited requests get `429` with the standard `RateLimit` headers. `GET /health` (process up) and `GET /ready` (database reachable) are meant for load balancers and orchestrators.

```bash
TOKEN=$(curl -s localhost:3000/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"joao@acme.example","password":"demo-password-123"}' | jq -r .data.token)

curl -s localhost:3000/v1/orders -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H 'idempotency-key: breakfast-2026-11-03' \
  -d '{"deliveryDate":"2026-11-03","items":[{"productId":"<id from /v1/products>","quantity":30}]}'
```

## Webhooks

Each bakery receives a `POST` to its webhook URL:

```http
POST /webhooks HTTP/1.1
Content-Type: application/json
X-Pao-Nosso-Event: order.placed
X-Pao-Nosso-Delivery-Id: 7330dfca-c7b9-4692-9933-39c2cd017629
X-Pao-Nosso-Attempt: 1
X-Pao-Nosso-Signature: t=1793669988,v1=5f0c…

{
  "id": "7330dfca-c7b9-4692-9933-39c2cd017629",
  "type": "order.placed",
  "createdAt": "2026-11-03T01:39:48.213Z",
  "data": {
    "order": {
      "id": "17f34ef0-86bd-4490-b131-9d29938649b2",
      "deliveryDate": "2026-11-03",
      "placedVia": "mcp",
      "company": { "id": "…", "name": "Acme Tecnologia" },
      "items": [{ "productId": "…", "name": "Pão de Queijo", "unit": "un", "quantity": 30, "unitPrice": "2.50", "subtotal": "75.00" }],
      "total": "75.00"
    }
  }
}
```

To verify a webhook, compute `HMAC-SHA256(webhookSecret, "<t>.<raw body>")`, compare it with `v1` in constant time and reject timestamps older than five minutes. [`verifySignature`](src/modules/webhooks/signature.ts) is a reference implementation, and the [demo receiver](scripts/demo-bakery.ts) uses it.

- Delivery is at least once. Use `id` to ignore duplicates.
- Any `2xx` counts as delivered. Anything else, or no answer within 10 seconds, is retried after about 30s, 1m, 2m, 4m and 8m (`WEBHOOK_MAX_ATTEMPTS`, default 6). After the last attempt the delivery is marked as failed and an alert goes to `ALERT_WEBHOOK_URL`.
- Redirects are not followed.
- `GET /v1/bakeries/me/webhook-deliveries` shows each delivery with its last error, and `POST …/:id/retry` sends a failed one again with a fresh set of attempts.
- `GET /v1/bakeries/me/orders` lists the same orders, for bakeries that prefer polling or need to reconcile after an outage.

## Design decisions

**An outbox table instead of a message broker.** An order and its notifications must be saved together: writing to the database and then to a queue can lose the message if the second step fails. Keeping both in one PostgreSQL transaction removes that gap, and `SKIP LOCKED` makes Postgres a reliable queue at this scale. A broker such as SQS can later carry the messages without changing that guarantee.

**Stateless MCP over HTTP.** Agents connect to the running API with an API key, the same way any other client does. There is no session state to share between instances, and each key only reaches its own company's data.

**Authorization comes from credentials, never from the URL.** Company routes read the company from the token or key (`/api-keys`, not `/companies/:id/api-keys`), and bakery routes use `/bakeries/me`. There is no id to tamper with.

**Revocable JWTs without a session store.** A plain JWT cannot be taken back before it expires. Each user has a `tokenVersion` that goes into the token and is checked on every request (the same query already loads the user to check it is active), so logout and password changes are immediate without Redis or a token blocklist.

**Money as strings.** `0.1 + 0.2` is not `0.3` in JavaScript. Prices are `Decimal` in the database and in the code, and leave the API as strings with two decimals.

## Configuration

Every variable is documented in [.env.example](.env.example) and validated at startup, so the process refuses to start with a weak or missing secret. The ones that matter in production: `JWT_SECRET` and `API_KEY_PEPPER` (32+ random characters), `WEBHOOK_ALLOW_PRIVATE_URLS=false`, `TRUST_PROXY` when running behind a load balancer, and `ALERT_WEBHOOK_URL`.

## Running in containers

```bash
docker compose --profile app up --build
```

Builds the image (multi-stage, runs as a non-root user), applies the migrations in a one-off `migrate` container, then starts the API and the worker. Secrets come from `.env`.

## Tests

```bash
npm test            # unit and integration tests (uses the pao_nosso_test database from docker compose)
npm run test:unit   # no database needed
npm run typecheck && npm run lint
```

Integration tests run against a real PostgreSQL database, applying the migrations and truncating tables between tests. They refuse to run against a database whose name does not end with `_test`. Set `TEST_DATABASE_URL` to use another server.

## Project structure

```text
src/
  app.ts, server.ts       Express app and HTTP server
  worker.ts               Webhook delivery worker
  config/env.ts           Environment validation
  lib/                    Shared helpers: money, time zones, CNPJ, passwords, API keys, errors
  middleware/             Authentication, rate limiting, error handling
  modules/
    bakeries/ products/ companies/ users/ api-keys/ orders/   Routes and services per domain
    webhooks/             Outbox dispatcher, signatures, SSRF guard, retry policy
  mcp/                    MCP server and its HTTP endpoint
prisma/                   Schema, migrations, seed and demo data
scripts/demo-bakery.ts    Local webhook receiver for the demo
test/                     Unit and integration tests
```

## Roadmap

- OpenAPI spec generated from the Zod schemas
- Short-lived access tokens with refresh tokens, and e-mail verification and invitations for team members
- Approval of new bakeries by the platform before they can sell
- OAuth for MCP clients, so each person approves the agent instead of sharing a key
- Accent-insensitive search (`pao de queijo` finding `pão de queijo`)
- Bakeries accepting or rejecting an order through the API

## License

[MIT](LICENSE)
