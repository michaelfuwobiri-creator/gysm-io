# Master specification alignment

The user supplied [MASTER_SPEC.md](MASTER_SPEC.md) on 2026-12-23 after earlier
prototype/integration work. The specification is now the project target. Saving
it does not implement it or satisfy its Definition of Done. All live-verification
checkboxes intentionally remain unchecked.

## Decisions required before affected implementation

1. **Project topology:** Earlier the user requested one existing `gysm` Vercel
   project, not a separate API project. The master spec describes an external
   Nest backend-domain proxy and a new subtree monorepo layout. Confirm whether
   the one-project requirement still applies and whether the existing repository
   is to be reorganized or imported into another named repository. Do not move
   the existing application or change production Root Directory implicitly.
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
- Current GET approvals returns a combined snapshot; the new `{ items }` endpoints
  and separate audit endpoint require coordinated frontend/server contract changes.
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
- Latest integration preview failed when Next auto-enabled strictNullChecks for
  hybrid Pages/API routing. A compatibility fix preserving the repository's
  pre-existing false setting was committed separately; its deployed result was
  not verified when the user interrupted the work.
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
