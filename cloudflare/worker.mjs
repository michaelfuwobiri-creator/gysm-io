// Cloudflare entry point: the OpenNext-built app plus the scheduled jobs that
// vercel.json runs on Vercel. Each cron calls the same CRON_SECRET-protected route.
import { DurableObject } from "cloudflare:workers";
import app from "../.open-next/worker.js";
export { Workspace } from "./workspace.mjs";

// The app runs inside this Durable Object. A Worker gets 10 ms of CPU per
// request on the Free plan, less than rendering a page takes; a Durable Object
// gets 30 seconds on both plans.
export class Server extends DurableObject {
  fetch(request) {
    return app.fetch(request, this.env, this.ctx);
  }
}
// Near the database (us-east). One instance also keeps a busy day inside the
// Free plan's daily duration allowance.
const server = (env) => env.SERVER.get(env.SERVER.idFromName("main"), { locationHint: "enam" });

async function serve(request, env, ctx) {
  try {
    return await server(env).fetch(request);
  } catch (error) {
    // Restarted by a deploy, overloaded, or over a daily limit. Reads are safe
    // to try once more here; anything else could run twice, so report it.
    console.error("[server] object failed:", error?.message || error);
    if (request.method === "GET" || request.method === "HEAD") return app.fetch(request, env, ctx);
    return Response.json({ error: "GYSM is briefly unavailable. Please try again." }, { status: 503, headers: { "retry-after": "5" } });
  }
}

// Cloudflare numbers weekdays from Sunday = 1, so use names, never digits.
const JOBS = {
  "0 13 * * *": "/api/voiie/cron/hunt",
  "17 15 * * MON-FRI": "/api/voiie/cron/autopilot",
  "0 14 * * *": "/api/voiie/cron/renewals",
  "0 9 * * MON": "/api/cron/weekly-summary",
};

export default {
  fetch: serve,
  async scheduled(event, env) {
    const path = JOBS[event.cron];
    if (!path) throw new Error(`No job for cron "${event.cron}"`);
    const url = new URL(path, env.NEXT_PUBLIC_SITE_URL || "https://www.gysm.io");
    // Without a matching host header the app treats the URL as another site and
    // sends the job (and its secret) out over the network instead of running it.
    const request = new Request(url, {
      headers: { host: url.host, authorization: `Bearer ${env.CRON_SECRET}` },
    });
    const response = await server(env).fetch(request);
    await response.text();
    console.log(`[cron] ${path} -> ${response.status}`);
    if (!response.ok) throw new Error(`Cron ${path} returned ${response.status}`);
  },
};
