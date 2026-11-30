# Pão Nosso

[![CI](https://github.com/andrefmsouza/pao-nosso-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/andrefmsouza/pao-nosso-backend/actions/workflows/ci.yml)

B2B breakfast ordering API. Companies order breakfast for their teams from local bakeries, through a REST API or by letting an AI agent do it over MCP. Bakeries publish their catalog, receive each order as a signed webhook and accept or reject it.

Built with Node.js, TypeScript, Express 5, PostgreSQL and Prisma. Interactive API docs at `/docs` (OpenAPI 3.1).

## Highlights

- **Remote MCP server with OAuth 2.1.** Claude, or any MCP client, discovers the authorization server on its own, registers itself (RFC 7591) and sends the person to a consent screen where they log in, set a spending cap for the agent and approve. Headless agents can use a company API key instead.
- **Guardrails for AI agents.** Every agent has an optional spending cap per order, `place_order` is idempotent, agents are told to treat text written by bakeries as data, and people can see and disconnect their agents at any time.
- **Webhooks and e-mails that are not lost.** An order and the webhooks it triggers, or an invitation and its e-mail, are saved in the same transaction (transactional outbox). A worker sends them, claiming rows with `FOR UPDATE SKIP LOCKED`, retrying with exponential backoff and jitter, and picking up work left behind by a crashed worker.
- **Signed webhooks and SSRF protection.** HMAC-SHA256 over a timestamp and the raw body. Bakeries choose their webhook URLs, so the server only calls public https addresses, checking DNS when the URL is saved and again when connecting (which also stops DNS rebinding).
- **A marketplace with rules.** New bakeries wait for a platform admin before they appear in the catalog. Each bakery accepts or rejects its part of an order (rejections only until the cutoff, while the company can still order elsewhere), and the company is told by e-mail.
- **Complete account lifecycle.** E-mail verification, invitations for team members, password reset, 15-minute access tokens with rotating refresh tokens (reusing a rotated token ends the login), logout everywhere and immediate revocation when a user is deactivated.
- **API keys with a lifecycle.** Stored as HMAC hashes and shown once, they expire, need the user's password to be created (a stolen session is not enough to mint one), trigger an e-mail to their owner and can never manage the account, the team or other keys.
- **Rate limits that hold across instances.** Per IP for anonymous traffic, per key for integrations (whatever the IP) and per IP for invalid keys, with counters in PostgreSQL. Login, sign-up and password checks have a stricter limit.
- **Details that usually go wrong, done right.** Money as decimals that travel as strings (`"12.50"`), the daily cutoff computed in `America/Sao_Paulo` whatever the server time zone, accent-insensitive search (`pao de queijo` finds `Pão de Queijo`, backed by a trigram index), CNPJ check digits including the alphanumeric format adopted in 2026.
- **Security basics covered.** scrypt password hashing, JWTs pinned to HS256 with separate audiences for companies and platform admins, every issued secret stored only as an HMAC, Helmet headers, `Cache-Control: no-store`, errors in RFC 9457 format with a request id.
- **Tested against a real database.** Unit tests plus integration tests on PostgreSQL covering authorization, sessions, OAuth, retries, idempotency and rate limits. GitHub Actions runs them with lint, type checks, the build, an OpenAPI drift check and `npm audit` on every push.

## How it works

```mermaid
flowchart LR
    agent["AI agent<br/>(Claude or another MCP client)"] -- "MCP over HTTP<br/>OAuth 2.1 or API key" --> api
    company["Company app"] -- "REST + JWT" --> api
    bakery["Bakery system"] -- "REST + bakery API key" --> api
    admin["Platform admin"] -- "REST + admin JWT" --> api
    api["API<br/>(Express)"] -- "changes + outbox rows<br/>in one transaction" --> db[("PostgreSQL")]
    worker["Worker"] -- "claims due rows<br/>(SKIP LOCKED)" --> db
    worker -- "signed POST,<br/>retries with backoff" --> hook["Bakery webhook"]
    worker -- "SMTP" --> mail["E-mail"]
```

1. A company places an order, by REST or through an agent using the MCP tools.
2. The API checks the cutoff, prices and spending cap, then saves the order, one part per bakery and one webhook per bakery in a single transaction.
3. The worker delivers each webhook as a signed `order.placed` event. Each bakery only sees its own items.
4. Each bakery accepts or rejects its part through the API. A rejection e-mails whoever placed the order.
5. Cancelling before the cutoff sends `order.cancelled` to the bakeries that already had the order.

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

| Process  | What it does                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| `api`    | REST API, MCP server and OAuth endpoints on http://localhost:3000, docs on http://localhost:3000/docs        |
| `worker` | Sends webhooks and e-mails from the outboxes. In development, e-mails (with their links) go to this log      |
| `bakery` | Demo receiver on :4000 that plays the seeded bakeries: verifies each signature, prints and answers the order |

"Padaria Central" answers `503` to the first two attempts on purpose, so you can watch the retries, and rejects orders above R$ 200.

### Demo accounts

All demo users log in with the password `demo-password-123`.

| Who                           | Credential                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| Acme admin                    | `joao@acme.example`                                                                  |
| Acme member                   | `maria@acme.example`                                                                 |
| StartupXYZ admin              | `carlos@startupxyz.example`                                                          |
| Platform admin                | `admin@paonosso.example` (log in at `/v1/admin/auth/login`)                          |
| Acme agent key (cap R$ 500)   | `cpk_demo_acme_00000000000000000000000000000000000`                                  |
| StartupXYZ agent key (no cap) | `cpk_demo_startupxyz_000000000000000000000000000000`                                 |
| Bakery keys                   | `bak_demo_pao_de_mel_…` and the others in [prisma/demo-data.ts](prisma/demo-data.ts) |

These values are public. Never reuse them outside a local demo. In a real deployment, create platform admins with `npm run admin:create -- <email> "<name>"`, which prints a random password once.

## Connect an agent

With [Claude Code](https://docs.claude.com/en/docs/claude-code), add the server and let OAuth do the rest:

```bash
claude mcp add --transport http pao-nosso http://localhost:3000/mcp
```

Claude finds the authorization server through `/.well-known/oauth-protected-resource/mcp`, registers itself and opens the consent screen in your browser. Log in as `joao@acme.example`, optionally set a spending cap and approve. Then ask something like:

> Compare the price of pao de queijo across the bakeries and order 30 from the cheapest one for tomorrow's breakfast.

For agents without a browser, use a company API key instead:

```bash
claude mcp add --transport http pao-nosso http://localhost:3000/mcp --header "X-API-Key: cpk_demo_acme_00000000000000000000000000000000000"
```

People see their connected agents at `GET /v1/me/connected-apps` and disconnect them with `DELETE /v1/me/connected-apps/:id`; the agent's tokens stop working at once.

### How the OAuth server works

| Endpoint                                    | Standard                                |
| ------------------------------------------- | --------------------------------------- |
| `/.well-known/oauth-protected-resource/mcp` | Protected resource metadata, RFC 9728   |
| `/.well-known/oauth-authorization-server`   | Authorization server metadata, RFC 8414 |
| `POST /register`                            | Dynamic client registration, RFC 7591   |
| `/authorize` → `/oauth/consent`             | Authorization code with PKCE (S256)     |
| `POST /token`                               | Code exchange and refresh               |
| `POST /revoke`                              | Token revocation, RFC 7009              |

- Every client is registered as a public client: MCP clients run on people's machines and cannot keep a secret, PKCE protects the exchange, and no client secret is ever stored.
- Tokens are bound to the `/mcp` resource (RFC 8707), last one hour, and refresh tokens rotate. Reusing a refresh token or an authorization code revokes the whole connection.
- The consent page escapes everything the client registered, shows where it will redirect, runs no script and sends a CSP that only allows posting the form to itself and the client's redirect origin.

### MCP tools

| Tool                 | What it does                                                                  |
| -------------------- | ----------------------------------------------------------------------------- |
| `get_ordering_rules` | Today's date, cutoff, valid delivery dates and the spending cap of this agent |
| `list_bakeries`      | Approved bakeries and how many products each one has                          |
| `search_products`    | Search the catalog by name (accents optional), bakery or unit                 |
| `compare_prices`     | The same product across bakeries, cheapest first                              |
| `place_order`        | Order for a delivery date. Accepts an idempotency key                         |
| `list_orders`        | Order history with filters                                                    |
| `get_order`          | Order details, with each bakery's answer and webhook status                   |
| `get_todays_orders`  | Orders for delivery today                                                     |
| `cancel_order`       | Cancel before the cutoff and notify the bakeries                              |

The MCP server is stateless (Streamable HTTP): each request creates a server bound to the company behind the token or key.

## REST API

The full reference is at [`/docs`](http://localhost:3000/docs) (Swagger UI) and in [docs/openapi.json](docs/openapi.json). The request schemas in it are the same Zod schemas the API validates with, and CI fails if the file drifts from the code.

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

| Area     | Routes                                                                                                                                                                                                                                              | Who                 |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Accounts | `POST /companies`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/verify-email`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/accept-invitation`; `GET /me`, `POST /me/password`, `/me/verification-email`, `/me/connected-apps` | Public or user      |
| Team     | `GET POST /users`, `PATCH /users/:id`, `POST /users/:id/invitation`, `GET POST DELETE /api-keys`                                                                                                                                                    | Company admin       |
| Catalog  | `GET /products`, `/products/compare?name=`, `/products/:id`, `/bakeries`, `/bakeries/:id`                                                                                                                                                           | Public              |
| Orders   | `POST GET /orders`, `GET /orders/rules`, `/orders/today`, `/orders/:id`, `POST /orders/:id/cancel`                                                                                                                                                  | Company user or key |
| Bakeries | `POST /bakeries`; `GET PATCH DELETE /bakeries/me`; `/bakeries/me/orders` with `accept` and `reject`; products, credentials and webhook deliveries under `/bakeries/me`                                                                              | Bakery key          |
| Platform | `POST /admin/auth/login`, `GET /admin/bakeries`, `POST /admin/bakeries/:id/approve`, `reject`, `suspend`                                                                                                                                            | Platform admin      |

Company routes accept an access token (`Authorization: Bearer <token>`) or a company API key (`X-API-Key: cpk_…`). Account, team and key management only accept a person's token. Every response carries `X-Request-Id`, and rate-limited requests get `429` with the standard `RateLimit` headers. `GET /health` (process up) and `GET /ready` (database reachable) are meant for load balancers.

```bash
TOKEN=$(curl -s localhost:3000/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"joao@acme.example","password":"demo-password-123"}' | jq -r .data.accessToken)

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
- Any `2xx` counts as delivered. Anything else, or no answer within 10 seconds, is retried after about 30s, 1m, 2m, 4m and 8m (`WEBHOOK_MAX_ATTEMPTS`, default 6). After the last attempt the delivery is marked as failed and an alert goes to `ALERT_WEBHOOK_URL`. Redirects are not followed.
- After receiving the order, answer it with `POST /v1/bakeries/me/orders/:id/accept` or `/reject` (with a reason, until the cutoff).
- `GET /v1/bakeries/me/webhook-deliveries` shows each delivery with its last error, and `POST …/:id/retry` sends a failed one again. `GET /v1/bakeries/me/orders` lists the same orders for bakeries that prefer polling.

## Design decisions

**An outbox table instead of a message broker.** An order and its notifications must be saved together: writing to the database and then to a queue can lose the message if the second step fails. Keeping both in one PostgreSQL transaction removes that gap, and `SKIP LOCKED` makes Postgres a reliable queue at this scale. The same pattern sends e-mails. A broker such as SQS can later carry the messages without changing that guarantee.

**OAuth built on the MCP SDK, with the consent screen in this API.** The SDK implements the protocol endpoints; this project implements the provider: storage, PKCE checks, token rotation, revocation and the consent page. Agents act for the person who approved them, within the cap that person chose, so an agent can never do more than its user.

**Authorization comes from credentials, never from the URL.** Company routes read the company from the token or key (`/api-keys`, not `/companies/:id/api-keys`), and bakery routes use `/bakeries/me`. There is no id to tamper with.

**Short access tokens, revocable at once.** Access tokens last 15 minutes and carry the user's `tokenVersion`, which is checked on every request (the same query already loads the user to check it is active). Logout, password changes and deactivation bump it, so access ends at once without a token blocklist. Refresh tokens rotate and are stored as HMACs.

**Every secret the API issues is stored as an HMAC.** API keys, refresh tokens, e-mail links and OAuth tokens are long random strings, so a keyed HMAC with a pepper outside the database is enough: a database leak alone reveals none of them. Sent e-mails are cleared from the outbox because they hold single-use links.

**Money as strings.** `0.1 + 0.2` is not `0.3` in JavaScript. Prices are `Decimal` in the database and in the code, and leave the API as strings with two decimals.

## Configuration

Every variable is documented in [.env.example](.env.example) and validated at startup, so the process refuses to start with a weak or missing secret. The ones that matter in production: `JWT_SECRET` and `API_KEY_PEPPER` (32+ random characters), `PUBLIC_URL` (https), `APP_URL`, `MAIL_TRANSPORT=smtp` with `SMTP_URL`, `WEBHOOK_ALLOW_PRIVATE_URLS=false`, `TRUST_PROXY` behind a load balancer, and `ALERT_WEBHOOK_URL`.

## Running in containers

```bash
docker compose --profile app up --build
```

Builds the image (multi-stage, runs as a non-root user), applies the migrations in a one-off `migrate` container, then starts the API and the worker. Secrets come from `.env`. To create a platform admin there: `docker compose --profile app run --rm migrate npm run admin:create -- admin@example.com "Ana Admin"`.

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
  worker.ts               Sends webhooks and e-mails, cleans up expired rows
  config/env.ts           Environment validation
  lib/                    Shared helpers: money, time zones, search, CNPJ, passwords, secrets, errors
  middleware/             Authentication, rate limiting, error handling
  modules/
    auth/                 Login, refresh tokens, verification, invitations, password reset
    companies/ users/ api-keys/ orders/ products/ bakeries/ admin/   Routes and services per domain
    emails/               E-mail outbox and its dispatcher
    webhooks/             Webhook dispatcher, signatures, SSRF guard, retry policy
  mcp/                    MCP server, its endpoint and the OAuth provider and consent screen
  openapi/                OpenAPI 3.1 document built from the Zod schemas, and /docs
prisma/                   Schema, migrations, seed and demo data
scripts/                  Demo bakery receiver, admin creation, OpenAPI export
test/                     Unit and integration tests
```

## License

[MIT](LICENSE)
