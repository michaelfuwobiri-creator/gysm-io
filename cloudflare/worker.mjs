// Cloudflare entry point: the OpenNext-built app plus the scheduled jobs that
// vercel.json runs on Vercel. Each cron calls the same CRON_SECRET-protected route.
import app from "../.open-next/worker.js";

// Cloudflare numbers weekdays from Sunday = 1, so use names, never digits.
const JOBS = {
  "0 13 * * *": "/api/voiie/cron/hunt",
  "17 15 * * MON-FRI": "/api/voiie/cron/autopilot",
  "0 14 * * *": "/api/voiie/cron/renewals",
  "0 9 * * MON": "/api/cron/weekly-summary",
};

export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    const path = JOBS[event.cron];
    if (!path) throw new Error(`No job for cron "${event.cron}"`);
    const url = new URL(path, env.NEXT_PUBLIC_SITE_URL || "https://www.gysm.io");
    // Without a matching host header the app treats the URL as another site and
    // sends the job (and its secret) out over the network instead of running it.
    const request = new Request(url, {
      headers: { host: url.host, authorization: `Bearer ${env.CRON_SECRET}` },
    });
    const response = await app.fetch(request, env, ctx);
    await response.text();
    console.log(`[cron] ${path} -> ${response.status}`);
    if (!response.ok) throw new Error(`Cron ${path} returned ${response.status}`);
  },
};
