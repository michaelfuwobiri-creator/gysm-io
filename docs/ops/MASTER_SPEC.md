# GYSM OPS — MASTER SCOPE, ARCHITECTURE & MERGE SPECIFICATION

> User-supplied master specification, received 2026-12-23. Saved as requirements,
> not as a claim that these requirements are implemented or verified. See
> [SPEC_ALIGNMENT.md](SPEC_ALIGNMENT.md) for known conflicts and migration gaps.

## 1. Mission & Product Context
- **Product:** **Gysm Ops** (`جيسم أوبس`) — an autonomous B2B operations, compliance, and Human-in-the-Loop (HITL) approval platform for UAE SMEs, built as part of the **Gysm.io** ecosystem.
- **Target Milestone:** **Dubai Create AI Agents Championship** (submission deadline January 2027, Grand Final May 2027).
- **Languages:** Fully bilingual **English (`EN`, `dir="ltr"`)** and **Arabic (`العربية`, `dir="rtl"`)** across all UI views, approval cards, status badges, and sample payloads.
- **Core Value Prop:** From messy supplier message (WhatsApp, voice note, PDF) → structured extraction → **0% LLM math** deterministic UAE tax/TRN compliance check → HITL CEO approval gate → immutable SHA-256 hash-chained audit log → updated internal ledger & Gysm-hosted supplier portal.

---

## 2. Full Functional Scope (In Scope)
1. **Multimodal Ingestion & Triage (`POST /api/ops/webhooks/invoice`)**
   - Ingest WhatsApp Business messages, mixed Arabic/English voice note transcripts, PDF invoices, and external webhooks.
   - Verify HMAC-SHA256 signatures (`x-gysm-signature-256`) against `rawBody` using `crypto.timingSafeEqual`.
   - Validate payloads with Zod (`InvoiceEnvelopeSchema`).
   - Persist idempotently to `ingestion_events` (safe against webhook retries via `(tenant_id, external_ref)`).

2. **Deterministic UAE Tax & TRN Engine (`packages/deterministic-tax/src/uaeTaxEngine.ts`)**
   - **0% LLM Arithmetic:** All financial math runs strictly in pure TypeScript using integer fils.
   - Validate UAE 15-digit TRN format (`100` prefix check; note clearly in UI that format check is not live FTA registration verification).
   - Compute exact **5% VAT** and total payable in AED.
   - Evaluate **9% UAE Corporate Tax** deductibility flags (`packaging`, `logistics`, `entertainment`, `fines`, `services`).
   - Flag any invoice exceeding the tenant's **AED 10,000** approval threshold or containing compliance warnings.

3. **Human-in-the-Loop (HITL) Approval Engine (`POST /api/ops/approvals/:id/decision`)**
   - Queue flagged or over-threshold items in `approval_requests` (`status = 'pending'`).
   - Support 1-tap **Approve & Schedule** (`approved`) and **Reject** (`rejected`) with optional `reason`.
   - Lock rows with `SELECT ... FOR UPDATE` inside a tenant-scoped transaction.
   - Return `200` on valid transition; return `409 Conflict` on conflicting duplicate decisions (or idempotent replay on identical decision).
   - Sync `ingestion_events.status` (`approved_for_posting` / `rejected`).

4. **Immutable SHA-256 Hash-Chained Audit Log (`GET /api/ops/audit-logs`)**
   - Append-only table `audit_logs` recording `actor_type`, `actor_id`, `action`, `target_ref`, `payload_hash`, `prev_hash`, `entry_hash`, and `created_at`.
   - Lock the tenant's latest audit row (`FOR UPDATE`) before inserting to prevent chain forks.
   - **Genesis Hash Rule:** Always use `'0'.repeat(64)` (64 zeros, NOT `'GENESIS'`) as the fallback for the first row's `prev_hash` so live Neon rows match the frontend **Verify chain** button.
   - Formula: `entry_hash = sha256(prevHash | tenant_id | action | target_ref | payload_hash)`.

5. **Read & Demo Endpoints**
   - `GET /api/ops/approvals?tenant_id=<uuid>&status=pending` — returns `{ items: [...] }`.
   - `GET /api/ops/audit-logs?tenant_id=<uuid>` — returns `{ items: [...] }` ordered by `id ASC` with `coalesce(prev_hash, repeat('0', 64)) as prev_hash`.
   - *(Staging/Demo only)* `POST /api/ops/demo/replay` — signs sample fixtures server-side using `process.env.GYSM_WEBHOOK_SECRET` so the secret is never exposed to browser code.

6. **Sandboxed App & Micro-Portal Builder (`apps/app-builder-worker`)**
   - Propose UI, schema, and supplier micro-portal updates inside an isolated staging runner.
   - Never mutate live production tables without schema validation, automated checks, and HITL approval.

---

## 3. Hard Boundaries (Out of Scope / Strictly Forbidden)
- **No LLM Math:** Never compute VAT splits, totals, rounding, or Corporate Tax deductibility with an LLM.
- **No Unilateral Production Mutations:** No autonomous bank payouts, tax filings, contract signatures, or live DB migrations bypassing HITL gates.
- **No Cross-Tenant Leakage:** Every database query must be tenant-scoped via PostgreSQL RLS.
- **No Mutable Audit Logs:** The runtime DB role (`gysm_app`) must have `UPDATE` and `DELETE` revoked on `audit_logs`.
- **No Secrets in Client/Git:** Never commit `.env*`, API keys, or `GYSM_WEBHOOK_SECRET`; never expose webhook secrets to frontend code.

---

## 4. Technical Stack & Architecture
- **Backend Control Plane:** **Nest.js + Node.js** deployed on **Vercel** (`apps/control-plane`).
  - `src/main.ts`: Must enable `rawBody: true`, set `app.setGlobalPrefix('api/ops')`, and configure CORS via `ALLOWED_ORIGIN`.
- **Database:** **Neon Postgres** (serverless PgBouncer transaction pooling).
  - **CRITICAL RLS Rule:** Never use session-level `SET`. Always wrap queries inside a transaction using `SELECT set_config('app.current_tenant', $1, true)` via `NeonRlsService.withTenant(tenantId, fn)`.
  - Connect runtime using `DATABASE_URL` (pooled, restricted `gysm_app` role). Use `DATABASE_URL_UNPOOLED` (owner role) strictly for migrations.
- **Frontend Prototype:** Bilingual dark-mode enterprise workspace (`EN` / `العربية` RTL toggle) with:
  - Toggleable **Demo Mock Mode** and **Live API Mode** (base path `/api/ops`).
  - Seed fixtures: `AED 18,500` Packaging (HITL required), `AED 4,200` Office Services (auto-verified), `AED 6,500` Fine / Invalid TRN (flagged non-deductible).
  - Same-origin proxy in frontend `vercel.json` rewriting `/api/ops/:path*` to `https://<NESTJS_BACKEND_DOMAIN>.vercel.app/api/ops/:path*`.

---

## 5. How to Merge Gysm Ops into Existing Gysm.io Infrastructure
Use a **monorepo subtree merge** so existing Gysm.io deployments remain intact and paths never collide:

### Target Monorepo Layout (`gysm-ops`)
- `apps/gysm-core/` — Existing Gysm.io app-builder imported via Git subtree (`git read-tree --prefix=apps/gysm-core/ -u gysm-core/main`).
- `apps/control-plane/` — Nest.js API (`/api/ops/*`), HMAC webhooks, HITL approvals, Neon RLS service.
- `apps/app-builder-worker/` — Isolated sandbox generator for micro-portals and app patches.
- `packages/deterministic-tax/` — Pure TypeScript UAE TRN / VAT / CT engine + unit tests.
- `packages/pii-guard/` — Pre-LLM PII redaction & tokenization middleware.
- `packages/contracts/` — Shared Zod schemas for webhooks, invoices, and approvals.
- `packages/db/` — SQL migrations (`001_init.sql`) and RLS policies.

### Merge & Integration Rules
1. **Branching:** Always merge on a feature branch (`feat/merge-gysm-core`) → PR to `staging` → protected PR to `main`.
2. **Auth & JWT Continuity:** Gysm.io session/JWT tokens must pass `tenant_id` and `role` cleanly into both `gysm-core` and `control-plane` so RLS behaves identically across both apps.
3. **Environment Namespacing:** Keep secrets clearly separated (`GYSM_CORE_*` vs `GYSM_OPS_*`) in Vercel Project Settings.
4. **Database Isolation:** Prefix/namespace Gysm Ops tables cleanly (`tenants`, `ingestion_events`, `approval_requests`, `audit_logs`, `generated_apps`) and enforce `REVOKE UPDATE, DELETE ON audit_logs FROM gysm_app`.
5. **CI Verification Gate (`.github/workflows/ci.yml`):** Require `pnpm install --frozen-lockfile`, `packages/deterministic-tax` unit tests, `pnpm -r typecheck`, and `pnpm -r build` to pass before any merge to `staging` or `main`.

---

## 6. Definition of Done (Live Mode Verification Checklist)
- [ ] `pnpm -r typecheck`, `pnpm -r build`, and deterministic tax unit tests pass in CI.
- [ ] `POST /api/ops/webhooks/invoice` with signed `AED 18,500.00` packaging invoice returns `202`, computes `AED 925.00` VAT (`AED 19,425.00` total payable), creates 1 `pending` row in `approval_requests`, and appends to `audit_logs`.
- [ ] `POST /api/ops/approvals/:id/decision` (`approved`) returns `200`, updates `ingestion_events` to `approved_for_posting`, and chains `prev_hash` to the prior row's `entry_hash`.
- [ ] Duplicate decision call returns `409 Conflict` without creating a duplicate audit row.
- [ ] Frontend **Live API Mode** toggle refreshes real Neon data, passes **Verify chain**, and renders cleanly in both `EN` (LTR) and `العربية` (RTL).
