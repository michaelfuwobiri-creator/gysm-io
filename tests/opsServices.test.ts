import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
const config = JSON.parse(readFileSync("vercel.json", "utf8"));
describe("GYSM Ops single-project Node API integration", () => {
  it("keeps Next.js, Edge middleware and existing crons without Services", () => {
    expect(config.framework).toBe("nextjs");
    expect(config.services).toBeUndefined();
    expect(config.crons).toHaveLength(4);
    const route = readFileSync("pages/api/ops/[[...path]].ts", "utf8");
    expect(route).toContain("handleOpsRequest(req, res)");
    expect(route).toContain("bodyParser: false");
    expect(route).toContain("externalResolver: true");
    expect(readFileSync("middleware.ts", "utf8")).toContain("clerkMiddleware");
  });
  it("never proxies Ops to a separate project or rewrites existing public tables", () => {
    expect(readFileSync("next.config.js", "utf8")).not.toContain("OPS_API_ORIGIN");
    const sql = readFileSync("backend/ops/migrations/001_ops.sql", "utf8");
    expect(sql).not.toMatch(/\b(?:ON|TABLE|REFERENCES)\s+public\./i);
    for (const table of ["tenants","ingestion_events","approval_requests","audit_logs","generated_apps"]) expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ops.${table}`);
    expect(readFileSync("backend/ops/src/config.ts", "utf8")).toContain("process.env.OPS_DATABASE_URL");
    expect(readFileSync("backend/ops/src/config.ts", "utf8")).not.toMatch(/process\.env\.DATABASE_URL\b/);
  });
});
