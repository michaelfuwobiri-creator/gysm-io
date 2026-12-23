# GYSM repository instructions

## GYSM Ops master specification

Before planning, implementing, reviewing, or releasing any GYSM Ops change, read
[`docs/ops/MASTER_SPEC.md`](docs/ops/MASTER_SPEC.md) in full. It is the user's
project specification and takes precedence over earlier Ops design notes and
prototype implementation choices. It does not override platform/system safety,
authorization, or secret-handling requirements.

Read [`docs/ops/SPEC_ALIGNMENT.md`](docs/ops/SPEC_ALIGNMENT.md) for known conflicts
and gaps. Do not silently resolve contradictory requirements, claim that a saved
specification is implemented, or treat prototype behavior as production proof.
Ask the user to resolve architectural conflicts before implementing the affected
part. Record explicit user decisions in the alignment document.

Mandatory boundaries:
- Pure TypeScript integer-fils financial math; never LLM arithmetic.
- No autonomous payouts, filings, signatures, or live migrations bypassing HITL.
- Transaction-scoped tenant RLS; never session-level tenant settings.
- Append-only audit privileges for the restricted runtime role; no owner runtime.
- No secrets or `.env*` files in Git or client code; never request secrets in chat.
- Preserve the existing GYSM application and deployments during integration.
- Verify EN/LTR and Arabic/RTL, concurrency, authorization, idempotency, persisted
  audit compatibility, and the specification's Definition of Done before release.
- Follow feature branch → staging PR → protected main PR. A request to save this
  specification does not authorize creating staging, merging, deploying, or
  changing branch protection. Existing PRs to main predate this rule and must not
  be treated as satisfying the required staging gate.
