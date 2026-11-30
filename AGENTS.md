# Notes for coding agents

## Commands

- `npm run dev`: API (:3000), worker (webhooks and e-mails) and demo bakery receiver (:4000)
- `npm run admin:create -- <email> "<name>"`: creates a platform admin and prints its password once
- `npm run openapi`: regenerates `docs/openapi.json`
- `npm test`: unit and integration tests. Integration tests need PostgreSQL and a database whose name ends with `_test` (`docker compose up -d` creates `pao_nosso_test`). Override with `TEST_DATABASE_URL`.
- `npm run typecheck`, `npm run lint`, `npm run format`
- Schema changes: edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <change>`.

## Conventions

- ESM with NodeNext resolution: relative imports end in `.js`.
- TypeScript strict with `noUncheckedIndexedAccess`. No `any`.
- Each module in `src/modules/<name>` has a `*.routes.ts` (HTTP only) and a `*.service.ts` (Zod schemas and business logic). The MCP tools in `src/mcp` call the same services.
- Throw errors with the helpers in `src/lib/errors.ts`. They are rendered as RFC 9457 problem details with a stable `code`.
- Money: `Prisma.Decimal` inside, strings with two decimals in responses (`src/lib/money.ts`). Never use floats for prices.
- Dates: delivery dates are `YYYY-MM-DD` in `APP_TIMEZONE`. Use `src/lib/time.ts`, never `new Date().setHours()`.
- Anything that notifies a bakery goes through the `webhook_deliveries` outbox, written in the same transaction as the change.
- Company data is always scoped by the authenticated actor's `companyId`, never by an id from the URL or body.
- Routes that manage the account, the team or API keys use `requireUser()` and `userActor()`: API keys must never reach them.
- Anything that should end a user's sessions (logout, password change, deactivation) calls `revokeAllSessions`.
- E-mails go through the `email_messages` outbox (`queueEmail(tx, ...)`), in the same transaction as the change.
- Secrets the API issues (refresh tokens, e-mail links, OAuth tokens) use `generateSecret` and are stored with `hashSecret`, never in plain text.
- Product and bakery names keep a `searchName` (`searchKey()` in `src/lib/search.ts`); search against it, not `name`.
- After changing routes or request schemas, update `src/openapi/spec.ts` and run `npm run openapi` (CI checks `docs/openapi.json`).

## Do not

- Run `prisma migrate reset` or truncate tables outside a `_test` database.
- Log or return API keys, webhook secrets or password hashes, except where the API shows a new key once.
