# GYSM Ops control plane

Nest 11 / Node 24, deployed independently from the existing Next.js application.
Root Directory: `backend/ops`; include source files outside Root Directory so the
API and browser use the exact same `lib/ops/{audit,tax,types}.ts` contract.
No duplicate hash or tax implementation, no production frontend database changes.

## Activation (required before Live Mode can work)

1. Use a **dedicated Neon Ops database**. The main application's DATABASE_URL is
   deliberately not replaced. Set the backend's `DATABASE_URL` to its Neon pooled
   URL with username **gysm_app**. Startup/query checks reject owner, BYPASSRLS,
   privileged, table-owning or role-member accounts. Use separate preview data.
2. On an administrator's machine, set `DATABASE_URL_UNPOOLED` securely in that
   shell and run `cd backend/ops && npm ci && npm run migrate`. This is the **only**
   script that reads this variable. Do not add migration-owner credentials to
   deployed runtime environments; setting the variable alone does not migrate.
   The migration creates a NOLOGIN role if missing. A Neon administrator must
   enable LOGIN and set its password securely before using its connection URL.
   It intentionally fails on old audit rows with missing entry_hash rather than
   inventing historical hashes. Back up and reconcile such legacy chains first.
3. Provision tenants through the administrator's SQL session, not a public signup
   endpoint. `tenants.auth_subject` is a verified Clerk organization ID, or a
   Clerk user ID for a personal workspace; `id` is a fresh UUID. Example with
   administrator-supplied bound parameters:
   `INSERT INTO public.tenants (id, auth_subject, name) VALUES ($1,$2,$3)`.
   Unknown authenticated subjects receive 404. No invoice/header can choose the
   browser tenant. Personal workspace owners decide their own requests; shared
   organizations require the signed Clerk custom role `org:ceo` (not org:admin).
4. Set backend `CLERK_JWT_KEY` (PEM verification public key) or `CLERK_SECRET_KEY`
   from the **same Clerk instance** used by GYSM. `ALLOWED_ORIGIN` is an explicit,
   comma-separated list of frontend origins, no paths/wildcards. Clerk `azp`,
   session ID and subject must verify. The frontend gets fresh bearer tokens via
   `useAuth().getToken()`; the API never trusts cookies or forwarded tenant/roles.
5. Enter a random **32+ character** `GYSM_WEBHOOK_SECRET` as a Vercel Secret.
   No secret is embedded in the browser. Configure each deployment environment
   independently. After updating backend environment variables, redeploy backend.
6. Frontend `OPS_API_ORIGIN` is the backend's HTTPS origin, with no trailing slash.
   `next.config.js` rewrites `/api/ops/:path*` to the same backend prefix. This is a
   build-time setting: redeploy frontend after changing it. The new branch is
   wired to `https://gysm-ops-api.vercel.app`; production GYSM is unchanged.
   If an API target has Vercel Deployment Protection, the proxy cannot bypass it;
   do not remove protection or embed a bypass token to conceal this error.

Never paste secrets into chat, commit them, print them, or pass them as CLI
arguments. Enter them directly in Vercel's Environment Variables page or use
interactive `vercel env add NAME --project gysm-ops-api --environment production`
from your own terminal. `.env.example` contains names only. Runtime code never
reads `DATABASE_URL_UNPOOLED`. The runtime URL should enforce TLS as Neon requires.

## Routes

- `GET /api/ops/health`: process health only, explicitly not database readiness.
- `GET /api/ops/approvals`: authenticated tenant snapshot, `private, no-store`.
- `POST /api/ops/invoices/replay`: authenticated synthetic invoice intake for the
  existing replay buttons; `Idempotency-Key` UUID required. Not a provider webhook.
- `POST /api/ops/approvals/:id/decision`: CEO-only, validates decision/reason.
  Repeated/competing decisions return 409 without an audit append.
- `POST /api/ops/webhooks/invoice`: provider-only, signature required. JSON envelope:
  `{ tenant_id, timestamp, idempotency_key, invoice }`. `timestamp` is an ISO time
  within five minutes; both identifiers are UUIDs. Tenant is inside signed bytes.
  `x-gysm-signature-256` is `sha256=` plus lowercase HMAC-SHA256 hex over the exact
  UTF-8 request body. Response acknowledges intake, never returns the tenant ledger.
  Duplicate keys return the existing result; a different invoice with the same
  key returns 409. Keep provider event keys across retries. The shared webhook
  secret authorizes intake across provisioned tenants: restrict and rotate it.

JSON bodies are limited to 128 KiB. Invoice DTOs reject caller-supplied tenant,
actor, totals and unknown fields. Bilingual text has length limits. Tax is always
recomputed on the server. Browser requests use bearer tokens rather than ambient
cookies, preventing cookie-CSRF; verified authorized parties and origin checks
also constrain requests. CORS is not used as authorization.

## Transaction and audit invariants

Every request uses one checked-out `pg` connection from BEGIN through COMMIT or
ROLLBACK, always released. Role checks, authenticated subject lookup,
`set_config(...,true)` and queries all run on that connection. Transaction-local
settings cannot leak through Neon transaction pooling. A tenant advisory xact lock
serializes **every** chain writer and snapshot read; decisions also use FOR UPDATE.
Ledger changes and audit appends commit together. SELECT/INSERT-only audit grants,
REVOKE UPDATE/DELETE/TRUNCATE, FORCE RLS and mutation triggers add defense in depth.
These controls do not constrain the database administrator or a compromised API
holding arbitrary SQL execution. The hash chain is tamper-evident, not external
anchoring. Snapshot reads recompute the entire chain and fail closed if invalid.

Persisted rows use explicit fields (never hash DB-only seq). Dates normalize back
to ISO strings and payloads canonicalize using the **same** shared browser code.
`generated_apps` stores an unpublished supplier preview record; no portal publishing,
messages, actual payments or scheduling integrations are introduced. Existing VAT
and tax rules remain illustrative, not approved production accounting rules.

## Tests

`npm run typecheck`; `npm test` requires `OPS_TEST_ADMIN_URL` and
`OPS_TEST_RUNTIME_URL` pointing to a disposable **localhost** PostgreSQL cluster.
Tests create/reset schema policy objects and require an existing restricted
`gysm_app` login plus an admin role. Never aim these at a shared or live database.
The integration suite runs the real Nest HTTP server and PostgreSQL: two tenants,
pooled connection reset, cross-tenant writes, concurrent intake/decisions, rollback,
append-only grants/triggers, signed webhooks, HTTP DTO validation and client hash
verification after database roundtrip. Tests inject test identities only via
`createApp` options; deployed bootstrap never injects them. Production Clerk login
and Neon pooled behavior still require a configured deployed-environment check.
