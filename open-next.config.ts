// Minimal OpenNext config for Cloudflare Workers. Defaults: no external
// caching (in-memory only), no incremental cache, no queue -- this is the
// smallest config that produces a working Worker to validate the adapter
// against this app's actual routes before wiring up KV/D1-backed caching.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig();
