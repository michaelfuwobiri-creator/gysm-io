# Master specification alignment

The user supplied [MASTER_SPEC.md](MASTER_SPEC.md) on 2026-12-23 after earlier
prototype/integration work. The specification is now the project target. Saving
it does not implement it or satisfy its Definition of Done. All live-verification
checkboxes intentionally remain unchecked.

## Decisions required before affected implementation

1. **Project topology — resolved 2026-12-23:** The user confirmed keeping Ops
   inside the existing `gysm` Vercel project and repository. Preserve the current
   root Next app and embed Nest through its Node API route; no external backend
   proxy, new repository, subtree import or production Root Directory move.
   This explicit decision supersedes the master spec's separate backend-domain
   topology and mandatory subtree layout, but not its security or staging gates.
2. **Environment names:** The spec requires namespaced `GYSM_CORE_*` /
   `GYSM_OPS_*` secrets, while also naming literal `DATABASE_URL`,
   `DATABASE_URL_UNPOOLED`, `ALLOWED_ORIGIN`, and `GYSM_WEBHOOK_SECRET` reads.
   The existing GYSM project already has its own DATABASE_URL. Current integration
   uses OPS_DATABASE_URL to avoid changing it. Define an explicit per-app mapping
   without replacing the existing app connection or using owner credentials in Ops.
3. **Audit wire format and ordering:** The requested pipe-delimited entry formula
   differs from the prototype's canonical JSON metadata hash. Version the format
   and update producer, persistence and frontend verifier together; do not rewrite
   existing append-only records. Define byte encoding/escaping for the pipe format.
   `id ASC` must reflect insertion/chain order; current random UUID IDs do not
   guarantee this. Latest-row locking alone cannot lock an empty tenant chain;
   preserve a tenant-level lock (or equivalent) for concurrent genesis appends.
   PostgreSQL SELECT FOR UPDATE on audit_logs requires UPDATE privileges, which
   conflicts with the explicit append-only grants. Confirm the implemented safe
   alternative: lock the tenant row FOR UPDATE plus advisory transaction lock,
   then read the audit head without granting audit UPDATE.
4. **Tenant authorization:** A query-string tenant_id is a filter, never authority.
   Resolve or verify membership from a validated session/JWT before setting tenant
   RLS context. Define the signed tenant/role claim mapping and CEO permissions;
   never trust caller-provided roles or unsigned tenant headers.
5. **Duplicate decisions:** Section 2 allows identical-decision idempotent replay,
   whereas the DoD requires duplicate decisions to return 409. Default acceptance
   criterion is the stricter DoD (409, no extra audit row) unless the user explicitly
   selects the identical-decision replay exception.

## Known implementation gaps (not an exhaustive compliance review)

- Existing source uses npm, root Next.js and backend/ops, not the specified pnpm
  workspace, apps/* / packages/* layout, shared Zod contracts or staging CI gate.
- Existing prototype is white/fuchsia; the new target specifies dark mode.
- Tax currently lives in lib/ops/tax.ts with a fixed threshold, not the requested
  package and tenant-configurable threshold. Tax rules remain illustrative, not
  live tax advice or registration verification.
- Current provider intake receives a structured invoice envelope, not a complete
  WhatsApp/audio/PDF extraction pipeline. Its key/response contract differs from
  external_ref and HTTP 202. Current decisions default to Nest POST status and
  ingestion status approved, not the requested HTTP 200 / approved_for_posting.
- Read contract updated: approvals and audit-logs now return `{ items }`, enforce
  the authenticated tenant against optional query filters, and validate status.
  The frontend now uses a dedicated `/snapshot` endpoint for atomic workspace state.
  Decisions return HTTP 200; provider intake returns HTTP 202. Audit rows remain
  in sequence order, not random-UUID id order; format/ordered-id work is outstanding.
- Current audit entries use actor and canonical metadata, not separate actor_type /
  actor_id and the new hash formula. Genesis is already 64 zeros; preserving that
  alone does not make the different hash formulas interoperable.
- Existing replay is authenticated synthetic intake, not the specified staging-only
  server-signed `/demo/replay`. The isolated app-builder worker and PII guard are
  not implemented by the prototype.
- The single-project branch currently embeds Nest in a Next Node API route to
  preserve existing Edge middleware. A Services preview was rejected with
  `Edge Runtime is not supported in services`; do not repeat that deployment
  strategy without resolving the limitation. This is evidence from prior builds,
  not a claim that every topology is impossible.
- Integration preview 0bdf942 reached READY after explicitly preserving the
  repository's existing strictNullChecks=false setting. Its integrated Node API
  health endpoint returned HTTP 200 in a browser, confirmed by GYSM request logs.
  Health does not verify Neon. Updated API contracts need their own preview check.
- The main merge, protected staging/main gates, real Neon migration, restricted
  credential setup, tenant provisioning and authenticated live chain roundtrip
  are not completed. Prior local tests are not evidence of full master-spec
  compliance. Do not mark the new DoD complete from earlier test counts.
- Historical tracked environment example files predate the new no-`.env*` rule.
  Do not add further `.env*` files. Relocate examples to documentation in a scoped
  follow-up; do not rewrite repository history without explicit authorization.

## Release gate

Follow feature branch → staging PR → protected main PR. PR #25 currently targets
main and predates this requirement; it must not be merged as-is as a substitute
for staging review. Do not create/replace staging, retarget a PR, configure branch
protection, merge, deploy, provision resources, or run live migrations solely
because this specification was saved. Obtain the approvals required by the tool
and platform, and verify all master-spec acceptance criteria before release.

## Current blockers (2026-12-23 continuation)

- No `staging` branch exists (verified through GitHub branch/commit lookup).
  The available publisher can create/update feature PRs but cannot directly create
  a bare staging branch, retarget existing PR bases or perform protected merges.
  Do not simulate a protected merge by publishing source commits to main.
- GYSM has Clerk configuration but no OPS_DATABASE_URL or GYSM_WEBHOOK_SECRET
  configured at the last metadata-only check. The session cannot administer the
  externally managed Neon instance; user/admin setup is still required.
- Environment-name mapping and audit-format/version decisions listed above remain
  unresolved. Do not silently replace credentials or rewrite existing audit history.
