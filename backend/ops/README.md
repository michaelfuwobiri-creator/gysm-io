# GYSM Ops — integrated control plane

The existing **gysm** Vercel project serves the UI at `/ops` and the Nest API at
`/api/ops/*`, through `pages/api/ops/[[...path]].ts`. Next's Node API route embeds
one initialized Nest/Express application per warm function instance; it does not
start another server or proxy to another project. Raw body parsing is delegated
to Nest so provider HMAC validation sees unchanged bytes. All other Next.js
pages, APIs, Clerk/Edge middleware and crons retain their existing behavior.

Vercel Services was tested but rejected because this Next 14 app emits Edge
middleware, which Services does not support. Embedding Nest avoids a framework
upgrade or removing existing middleware. Nest/pg are externalized as server-only
Node dependencies during webpack bundling; Next traces them into the API function.

The backend uses the application's existing Clerk verification configuration.
It no longer calls `gysm-ops-api` or reads `OPS_API_ORIGIN`. The old project is
intentionally not deleted as part of this change. UI and API now build, deploy
and roll back together with the main application.

## Database: same database, isolated schema and credentials

Existing GYSM `DATABASE_URL` remains unchanged. The Ops service reads **only
`OPS_DATABASE_URL`**, a pooled connection to the **same Neon database** using the
restricted `gysm_app` login. It never falls back to the application's owner URL.
All functions share project environment variables; a schema/role boundary is
not a separate secrets sandbox. Use separate projects if credential isolation
between the UI and Ops backend is required.

All Ops queries and the executable migration target **`ops.*`**, not `public.*`.
Migration `migrations/001_ops.sql` creates five tables, FORCE RLS, policies,
append-only audit triggers and grants inside this namespace. It does not alter,
rename, drop or copy existing public application tables. It does not migrate any
older dedicated Ops database or `public`/historical Ops tables automatically.
Back up production and test on a Neon branch before applying. Existing incompatible
objects in `ops` require review; IF NOT EXISTS is not a general schema upgrader.

1. In a trusted administrator environment, set `DATABASE_URL_UNPOOLED` securely to
   the existing database's direct migration/admin URL. Run
   `cd backend/ops && npm ci && npm run migrate`. The deployed runtime and build
   do **not** run migrations. Only the migration script reads this credential.
2. If absent, the migration creates `gysm_app` as **NOLOGIN**, with no superuser,
   BYPASSRLS, CREATEROLE, CREATEDB or role memberships. A Neon administrator must
   securely configure its password and enable LOGIN. Do not use Neon's default
   elevated Console-created role unchanged. The runtime checks these attributes
   and rejects any role that owns Ops tables.
3. Set `OPS_DATABASE_URL` in **gysm**, not the separate API project: restricted
   role, pooled Neon hostname, same database, `sslmode=require` or `verify-full`.
   Do not change the main application's `DATABASE_URL` or `DIRECT_URL`.
4. Provision tenants through the administrator's SQL session:
   `INSERT INTO ops.tenants (id, auth_subject, name) VALUES ($1,$2,$3)`.
   Use a fresh UUID and an authenticated Clerk organization ID or personal user
   ID for auth_subject. Unknown authenticated subjects receive 404. Browser input
   never chooses a tenant. Personal workspace owners can decide their own
   requests; organizations require the signed Clerk custom role **org:ceo**.
5. Set a random 32+ character `GYSM_WEBHOOK_SECRET` as a Secret in **gysm**.
   Backend uses the same existing `CLERK_SECRET_KEY` or `CLERK_JWT_KEY` as frontend.
   `ALLOWED_ORIGIN` may add explicit comma-separated HTTPS frontend origins.
   Deployment, branch and production origins also come from Vercel system
   environment variables; never from caller-controlled Host headers.
6. Redeploy after changing environment variables. Sign in at `/ops`, enable Live
   Mode, replay an invoice, decide it, reload and verify the persisted audit chain.
   Health returning 200 alone is **not** proof that the database is configured.

Never put credentials into chat, source, CLI arguments or logs. Enter secret
values yourself in Vercel Environment Variables or interactive `vercel env add`.
Use an isolated Neon branch/tenant for Preview to avoid testing on real accounts.
The migration script reports success only after COMMIT and rolls back on failure.
Old audit rows with missing entry_hash cause a failure, not invented chain history.

## API contract

All browser requests use freshly retrieved **Clerk bearer tokens**, not ambient
cookies. Signed `azp`, session ID, subject and CEO role are verified. This avoids
cookie-CSRF, and explicit origin checks restrict browsers further. Same-domain
routing removes external CORS/cookie forwarding complexity, not authentication.

- `GET /api/ops/health`: process-only status, database explicitly not checked.
- `GET /api/ops/snapshot`: authenticated combined workspace state; private, no-store.
- `GET /api/ops/approvals?tenant_id=<uuid>&status=pending`: `{ items }` containing
  approvals from the authenticated tenant. Optional status is pending/approved/rejected.
- `GET /api/ops/audit-logs?tenant_id=<uuid>`: `{ items }` in chain/sequence order.
  A supplied tenant filter must equal the authenticated tenant, otherwise 403.
  The current audit format still uses random UUID ids; do not sort them by id.
  Master-spec hash version and ordered-id migration remain unresolved.
- `POST /api/ops/invoices/replay`: authenticated synthetic replay for existing UI
  buttons; UUID `Idempotency-Key`. Not a provider webhook.
- `POST /api/ops/approvals/:id/decision`: CEO-only, validates decision/reason;
  success returns HTTP 200; repeated/concurrent decisions yield 409 without another audit append.
- `POST /api/ops/webhooks/invoice`: provider HMAC required. Exact signed JSON:
  `{ tenant_id, timestamp, idempotency_key, invoice }`. UUID tenant and key;
  timestamp must be within five minutes. Header `x-gysm-signature-256` is `sha256=`
  plus lowercase HMAC-SHA256 hex over exact UTF-8 body bytes. Timestamp and tenant
  are inside signed bytes. Response acknowledges intake, never returns the ledger.
  Success returns HTTP 202. Shared webhook secret grants intake authority across provisioned tenants.

Duplicate ingestion keys preserve results; different invoice with the same key is
409. Bodies cap at 128 KiB. DTOs reject caller tenant/actor, totals and unknown
fields. Server recomputes tax using shared deterministic policy. Token lookup has
a 15-second bound, and a failed mode switch preserves the current mock ledger.

## Atomic persistence and audit

One checked-out PostgreSQL connection handles BEGIN, restricted-role checks,
authenticated tenant lookup, transaction-local set_config, all queries and
COMMIT/ROLLBACK. Always released. A tenant advisory transaction lock covers all
chain writers and snapshots, and the tenant row is locked FOR UPDATE. Decisions
also lock their approval row. The audit head is read without FOR UPDATE because
PostgreSQL row locking there requires audit UPDATE rights, forbidden by this role.
Tenant locking serializes the entire chain, including an empty genesis chain. Ledger,
approval and audit rows commit together. SELECT/INSERT-only audit grants and
UPDATE/DELETE/TRUNCATE triggers enforce append-only behavior for the runtime role.

The frontend and backend import the same canonical SHA-256/tax/types code.
Snapshot reads normalize dates to ISO, omit DB-only sequence fields and recompute
the full chain after persistence, failing closed on mismatch. This is tamper
evidence, not protection against administrators, arbitrary SQL execution within
the API, or deletion of an externally unanchored chain suffix.

`generated_apps` records an **unpublished** supplier preview. No real payment,
scheduling, messaging or public supplier portal is introduced. VAT/CT rules stay
illustrative, not reviewed production accounting rules. Mock Mode stays default.

## Verification

Frontend: `npm test` and `npm run typecheck` at repository root.
Backend: `cd backend/ops && npm run typecheck && npm test`.
Backend tests require disposable localhost PostgreSQL URLs in `OPS_TEST_ADMIN_URL`
and `OPS_TEST_RUNTIME_URL`, with admin and existing restricted gysm_app logins.
They intentionally refuse remote database URLs and create colliding public tables
to prove this migration leaves public data/policies intact. Never run them on a
shared or live database. Tests cover RLS, pool reset, rollback, concurrent writes,
audit permissions, signed webhooks and hash verification after DB/HTTP roundtrip.
Production Clerk sessions and Neon pooler behavior require live-environment tests
once credentials, migration and tenant provisioning are complete.
