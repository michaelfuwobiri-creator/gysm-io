# Gysm Ops V1 — championship prototype

Open `/ops`. No new credentials, migrations, LLM calls or paid integrations are needed.
`npm ci && npm run dev`; tests: `npm test -- tests/ops.test.ts`.

## Demo script

1. The session begins with the AED 18,500 **net** packaging invoice. The engine
   reconstructs AED 925 VAT and AED 19,425 total; missing VAT split and CEO threshold
   create a pending request. Approve & Schedule records a **mock** scheduled status;
   it never initiates a payment, calendar task or external message.
2. Replay the AED 4,200 **net** office services PDF. AED 210 VAT / AED 4,410
   total is auto-verified with no approval request.
3. Replay the AED 6,500 **net** fine voice sample. Its invalid TRN and 0%
   deductible expense trigger review. Reject it with an optional reason.
4. Select a ledger supplier to inspect its transcript and micro-portal preview.
   The portal is a local preview, not a sent/published link or document upload form.
5. Toggle العربية. All key labels, supplier samples, warnings, decisions and action
   names switch language; root HTML `lang`/`dir` and logical CSS mirror the layout.
6. Verify the audit chain. Full SHA-256 hashes are shown (scroll on narrow screens).
   Replays intentionally create new events. All demo data resets on reload.

## Deterministic policy (not tax advice)

- Money is integer fils; nonnegative safe integers capped at AED 1 billion.
- Net × 5%, half-up to the nearest fil; total = net + VAT. The demo applies 5% to
  **every** fixture to demonstrate the requested engine, not to assert that actual
  fines are VAT-taxable. Real VAT scope/exemptions/recoverability need a qualified
  tax review and expanded rules before production.
- TRN: exactly 15 ASCII digits starting with `100`. This is format validation,
  **not** an FTA registry lookup or proof of supplier registration.
- CT model rate is 9%; packaging/logistics/services 100% deductible, entertainment
  50%, fines 0%. Deductible amount is the modeled net expense, **not** corporate tax
  owed or a promise of savings. No annual taxable-income threshold is modeled.
- CEO threshold is **strictly greater than AED 10,000 total payable (VAT-inclusive)**.
  Any compliance warning also requires review. Exactly AED 10,000 alone does not.
- A human may override warnings in this demo; a decision does not erase them.
- Web Crypto SHA-256 uses canonical JSON with recursively sorted keys (array order
  preserved), UTF-8, lowercase hex. `payload_hash = SHA256(canonical(payload))`;
  `entry_hash = SHA256(canonical(all entry fields except payload and entry_hash))`.
  Genesis `prev_hash` is 64 zeros. Timestamps are ISO strings. Use JSON-safe values
  and the shared `lib/ops/audit.ts` code on Node to avoid JSONB serialization drift.
- Serialized copy-on-write mock transactions prevent duplicate decisions and roll
  back failed hash operations. Snapshot copies prevent mutation of internal state.
  Client memory is **tamper-evident within a session**, not durable immutability:
  a privileged browser user can recompute the chain. A production backend needs
  append-only permissions, serialized chain heads, backups and external anchoring.

## Live API control plane

The Nest implementation, executable migration, deployment configuration, security
contract and activation steps are in [`backend/ops`](../../backend/ops/README.md).
The earlier schema below is a historical design reference; use only the backend
migration for the isolated ops schema in the existing database. Live Mode needs configured credentials
and an administrator-provisioned tenant. Mock Mode remains the default.

## Original prototype contract (historical)

Demo Mock Mode is ON by default. The same-origin base path defaults to `/api/ops`.
Click Live API Mode to GET its approvals snapshot. Switching commits only after a
successful response; errors preserve the current demo and display a bilingual
failure notice. Switching back restores the demo session. No new live endpoints
or database provisioning are included in this UI prototype.

Mount a Nest controller with the following suffixes behind a same-origin rewrite
(or at `/api/ops` in a separately configured Node/Nest deployment):

| Method | Suffix                    | Request    | Successful response |
| ------ | ------------------------- | ---------- | ------------------- |
| POST   | `/webhooks/invoice`       | `Invoice`  | `Snapshot`          |
| GET    | `/approvals`              | —          | `Snapshot`          |
| POST   | `/approvals/:id/decision` | `Decision` | `Snapshot`          |

Types live in `lib/ops/types.ts`. Snapshots contain `events`, `approvals` (including
recent decisions) and `audit_logs` in oldest-first order. Events are newest first.
GET must include ledger and audit data, not only pending requests. Monetary values
are fils. HTTP 409 means the decision already exists; the client has a dedicated
bilingual conflict notice. Errors must not become 200 responses with error bodies.
The client rejects malformed top-level snapshots and times out after 15 seconds.
This is a typed adapter, not a full runtime validator for an untrusted server.

### Backend implementation/security checklist

- Use DTO validation and authenticated same-origin sessions plus CSRF checks for
  browser mutations. Resolve tenant membership and actor from authentication;
  **never** trust an invoice-supplied tenant, role or actor. Require CEO permission
  for decisions. Verify provider webhook signatures before processing real intake.
- Recompute tax on the server using `evaluateInvoice`, not browser-provided totals.
  Separate synthetic fixture replay from real provider adapters and idempotency.
- Proposed, **unapplied** Neon SQL is `schema.sql` in a separate `ops` namespace.
  Tables: `ingestion_events`, `approval_requests`, `audit_logs`, `generated_apps`.
  Configure a non-owner, non-BYPASSRLS runtime role with least privilege. FORCE RLS
  does not constrain superusers/BYPASSRLS. Do not reuse migration credentials.
- On a single checked-out PostgreSQL connection, for **every** request transaction:

  ```sql
  BEGIN;
  SELECT set_config('app.current_tenant', $1, true);
  -- $1 is the authenticated tenant UUID. All reads/writes stay on this connection.
  -- Serialize each tenant's audit chain, including concurrent intake/decisions:
  SELECT pg_advisory_xact_lock(hashtextextended($1, 0));
  SELECT * FROM ops.approval_requests WHERE tenant_id = $1 AND id = $2 FOR UPDATE;
  -- 404 if missing; 409 if status is not pending.
  -- UPDATE ... WHERE tenant_id=$1 AND id=$2 AND status='pending' RETURNING ...;
  -- Update ledger status + insert audit entry with latest tenant prev_hash together.
  COMMIT;
  ```

  Use a Neon transaction-capable driver/Pool connection. Never call set_config on
  one pooled request and perform the query on another; `true` is transaction-local.
  Return 409 without appending a decision on a loser/duplicate. Bind all parameters.

- The same tenant advisory lock must cover _all_ audit writers. Read the latest
  head ordered by seq, compute canonical hashes in Node, insert before commit.
  Grant runtime SELECT/INSERT only on audit_logs; UPDATE/DELETE/TRUNCATE triggers
  add defense in depth, but do not protect against a database administrator.
- A real published supplier portal needs scoped expiring hashed tokens, limited
  disclosure and authenticated document handling; do not expose raw tenant IDs.
- Do not publish this demo as production accounting/compliance software until auth,
  RLS integration tests, concurrency tests against PostgreSQL, data retention, VAT
  treatment, filing rules, and portal security have been independently reviewed.
