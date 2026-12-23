import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
const config = JSON.parse(readFileSync("vercel.json", "utf8"));
describe("GYSM Ops single-project service routing", () => {
  it("routes only the Ops prefix to Nest, preserving all existing pages and APIs", () => {
    expect(config.services.web).toEqual({ root: ".", framework: "nextjs" });
    expect(config.services.ops).toMatchObject({ root: "backend/ops", framework: "nestjs", entrypoint: "src/main.ts" });
    const service = (path: string) => config.rewrites.find((r: any) => new RegExp(`^${r.source}$`).test(path))?.destination.service;
    for (const path of ["/api/ops", "/api/ops/approvals", "/api/ops/webhooks/invoice"]) expect(service(path)).toBe("ops");
    for (const path of ["/", "/ops", "/api/projects", "/api/ops-other", "/api/voiie/cron/hunt", "/api/webhooks/clerk", "/_next/static/test.js"]) expect(service(path)).toBe("web");
    expect(config.framework).toBeUndefined();
    expect(config.crons).toHaveLength(4);
  });
  it("never proxies Ops to a separate project or rewrites existing public tables", () => {
    const nextConfig = readFileSync("next.config.js", "utf8");
    expect(nextConfig).not.toContain("OPS_API_ORIGIN");
    const sql = readFileSync("backend/ops/migrations/001_ops.sql", "utf8");
    expect(sql).not.toMatch(/\b(?:ON|TABLE|REFERENCES)\s+public\./i);
    for (const table of ["tenants","ingestion_events","approval_requests","audit_logs","generated_apps"]) expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ops.${table}`);
    expect(readFileSync("backend/ops/src/config.ts", "utf8")).toContain("process.env.OPS_DATABASE_URL");
    expect(readFileSync("backend/ops/src/config.ts", "utf8")).not.toMatch(/process\.env\.DATABASE_URL\b/);
  });
});
