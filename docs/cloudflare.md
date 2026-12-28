# Running GYSM on Cloudflare Workers

The same code deploys to Vercel (`next build`) and Cloudflare (`npm run cf:build`).

## First deploy
Cloudflare dashboard > Workers & Pages > Create application > GitHub > `gysm-io`

- Worker name: `gysm-io` (must match `wrangler.jsonc`)
- Branch: `cloudflare-migration`
- Build command: `npm run cf:build`
- Deploy command: `npx wrangler deploy`
- Build variables: every `NEXT_PUBLIC_*` value plus `DATABASE_URL`, `CLERK_SECRET_KEY`,
  `STRIPE_SECRET_KEY`, `OPENAI_API_KEY` (read while pages are built)
- Runtime (Settings > Variables and Secrets): all production variables from Vercel, plus the two below

## Needed here but not on Vercel
- `ALLOWED_ORIGIN`: exact site origins for the Ops API, comma separated. Vercel fills this in itself.
- `OPS_DATABASE_URL`, `GYSM_WEBHOOK_SECRET`: only if Ops should go live. Production on Vercel never had
  them, so Ops there is the demo.

## How it fits the Free plan
- `Server` (Durable Object) runs the app: 30 s of CPU per request instead of a Worker's 10 ms.
- `Workspace` (Durable Object) is one private folder and simulated shell per user, replacing Vercel
  Sandbox for the Agent and Shell. 25 MB and 2,000 files each. No node, npm, python, git or internet.
  Files people had in Vercel Sandbox are not copied; published sites are in the database and are safe.
- Agent turns run 3 steps per request and continue by themselves, to stay under 50 outside calls.
- Daily Free allowance: 100,000 requests and 13,000 GB-s of object time (about 28 hours of one
  object being active). Past that, requests fail until 00:00 UTC. Workers Paid removes this.

## Demo or judging accounts
New accounts have no credits, so the Agent asks them to subscribe. Create the account, then put its
Clerk user id in `UNLIMITED_USER_IDS` (comma separated).

## Before copying variables
- `BACKEND_ENCRYPTION_KEY` must be the original value. A new one makes every stored connection and
  database password unreadable.
- Vercel hides "sensitive" values after saving, so take those from each provider's dashboard.
- The Free plan allows 64 variables. These are not referenced in the code and can be left behind:
  `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `STRIPE_30APPS_PRICE_ID`, `STRIPE_100APPS_PRICE_ID`, `STRIPE_200APPS_PRICE_ID`,
  `STRIPE_AGENCY_PRICE_ID`, `STRIPE_CREDITS_10_PRICE_ID`, `STRIPE_CREDITS_30_PRICE_ID`,
  `STRIPE_PAYG_PRICE_ID`, `STRIPE_PLUS_PRICE_ID`, `fal_api_key`, `indexnow_api_key`, `new_ad`.

## Not on Cloudflare yet
- Connecting a customer's own domain. It uses Vercel's API; on Cloudflare it needs Cloudflare for SaaS
  on the gysm.io zone. Until then the app says so instead of failing. Domains customers already
  connected keep pointing at Vercel.

## Cutover
1. Test on the `workers.dev` address. Production Clerk keys only accept gysm.io, so test sign-in
   with Clerk test keys or after the domain moves.
2. Move gysm.io DNS from GoDaddy to Cloudflare. Copy every record first: mail, Clerk, `*.gysm.io`.
3. Add routes for `gysm.io/*`, `www.gysm.io/*` and `*.gysm.io/*`, plus a proxied `*` DNS record, so
   published sites work. The free certificate covers `name.gysm.io` but not `www.name.gysm.io`.
4. Remove the crons from `vercel.json`, then enable them in `wrangler.jsonc`. Never run both.

`@opennextjs/cloudflare` is pinned to 1.14.10: from 1.16 it requires Next 15.
