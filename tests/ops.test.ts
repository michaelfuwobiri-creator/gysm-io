import { beforeAll, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { evaluateInvoice, validTrn } from "@/lib/ops/tax";
import { canonical, verifyChain } from "@/lib/ops/audit";
import { createLiveApi, createMockApi, OpsError } from "@/lib/ops/api";
import { fixtures } from "@/lib/ops/fixtures";
beforeAll(() => {
  vi.stubGlobal("crypto", webcrypto);
});
const service = fixtures[1];
describe("deterministic UAE prototype policy", () => {
  it("validates exactly 15 ASCII digits with a 100 prefix", () => {
    expect(validTrn("100123456789012")).toBe(true);
    for (const bad of [
      "200123456789012",
      "10012345678901",
      "1001234567890123",
      "10012345678901a",
      "١٠٠١٢٣٤٥٦٧٨٩٠١٢",
      " 100123456789012",
    ])
      expect(validTrn(bad)).toBe(false);
  });
  it("calculates exact 5% VAT and total in integer fils", () => {
    expect(evaluateInvoice(service)).toMatchObject({
      vat_fils: 21000,
      total_fils: 441000,
      requires_approval: false,
    });
    expect(evaluateInvoice(fixtures[0])).toMatchObject({
      vat_fils: 92500,
      total_fils: 1942500,
      requires_approval: true,
    });
  });
  it("rounds half-up to fils, including half-fil boundaries", () => {
    expect(evaluateInvoice({ ...service, net_fils: 9 }).vat_fils).toBe(0);
    expect(evaluateInvoice({ ...service, net_fils: 10 }).vat_fils).toBe(1);
    expect(evaluateInvoice({ ...service, net_fils: 30 }).vat_fils).toBe(2);
  });
  it("fines are non-deductible, invalid TRN is flagged", () => {
    const result = evaluateInvoice(fixtures[2]);
    expect(result).toMatchObject({
      deductiblePercent: 0,
      deductible_fils: 0,
      requires_approval: true,
      trn_valid: false,
    });
    expect(result.warnings).toEqual(["invalid_trn", "non_deductible"]);
  });
  it("entertainment is 50% deductible and requires compliance review", () => {
    expect(
      evaluateInvoice({ ...service, category: "entertainment" }),
    ).toMatchObject({
      deductiblePercent: 50,
      deductible_fils: 210000,
      requires_approval: true,
    });
  });
  it.each(["packaging", "logistics", "services"] as const)(
    "%s is fully deductible in this model",
    (category) => {
      expect(evaluateInvoice({ ...service, category }).deductiblePercent).toBe(
        100,
      );
    },
  );
  it("uses strictly ABOVE AED 10,000 total payable as threshold", () => {
    expect(
      evaluateInvoice({
        ...service,
        net_fils: 952381,
        supplied_vat_fils: 47619,
      }),
    ).toMatchObject({
      total_fils: 1000000,
      above_threshold: false,
      requires_approval: false,
    });
    expect(
      evaluateInvoice({
        ...service,
        net_fils: 952382,
        supplied_vat_fils: 47619,
      }),
    ).toMatchObject({
      total_fils: 1000001,
      above_threshold: true,
      requires_approval: true,
    });
  });
  it("flags missing VAT and mismatched VAT below threshold", () => {
    expect(
      evaluateInvoice({ ...service, supplied_vat_fils: undefined }).warnings,
    ).toContain("missing_vat");
    expect(evaluateInvoice({ ...service, supplied_vat_fils: 1 })).toMatchObject(
      { requires_approval: true, warnings: ["vat_mismatch"] },
    );
  });
  it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    "rejects unsafe monetary input %s",
    (net_fils) => {
      expect(() => evaluateInvoice({ ...service, net_fils })).toThrow(
        RangeError,
      );
    },
  );
});
describe("atomic mock workflows and audit chain", () => {
  it("ingests all fixtures and records a human decision with reason", async () => {
    const api = createMockApi();
    for (const fixture of fixtures) await api.ingest(fixture);
    const before = await api.list();
    expect(before.events).toHaveLength(3);
    expect(before.approvals).toHaveLength(2);
    expect(
      before.events.find((e) => e.invoice.fixture_id === service.fixture_id)
        ?.status,
    ).toBe("verified");
    const after = await api.decide(before.approvals[0].id, {
      decision: "rejected",
      reason: "Correct TRN required",
    });
    expect(after.approvals[0]).toMatchObject({
      status: "rejected",
      reason: "Correct TRN required",
    });
    expect(after.events[0].status).toBe("rejected");
    expect(after.audit_logs).toHaveLength(7);
    expect(after.audit_logs.slice(0, 6)).toEqual(before.audit_logs);
    expect(await verifyChain(after.audit_logs)).toBe(true);
  });
  it("one of two simultaneous decisions wins; the other is 409 with no extra audit entry", async () => {
    const api = createMockApi();
    const initial = await api.ingest(fixtures[0]);
    const id = initial.approvals[0].id;
    const results = await Promise.allSettled([
      api.decide(id, { decision: "approved" }),
      api.decide(id, { decision: "rejected" }),
    ]);
    expect(results[0].status).toBe("fulfilled");
    expect(results[1]).toMatchObject({
      status: "rejected",
      reason: { status: 409 },
    });
    const final = await api.list();
    expect(final.events[0].status).toBe("approved");
    expect(final.audit_logs).toHaveLength(3);
    expect(await verifyChain(final.audit_logs)).toBe(true);
  });
  it("does not expose mutable internal state and detects tampering", async () => {
    const api = createMockApi();
    const state = await api.ingest(fixtures[0]);
    state.events[0].status = "rejected";
    expect((await api.list()).events[0].status).toBe("pending");
    state.audit_logs[0].actor = "intruder";
    expect(await verifyChain(state.audit_logs)).toBe(false);
    const fresh = await api.list();
    fresh.audit_logs[0].payload = { changed: true };
    expect(await verifyChain(fresh.audit_logs)).toBe(false);
    expect(await verifyChain((await api.list()).audit_logs.reverse())).toBe(
      false,
    );
  });
  it("canonical JSON is key-order independent and failed operations do not change state", async () => {
    expect(canonical({ z: 1, a: { y: 2, b: 3 } })).toBe(
      canonical({ a: { b: 3, y: 2 }, z: 1 }),
    );
    const api = createMockApi();
    await expect(
      api.decide("missing", { decision: "approved" }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await api.list()).audit_logs).toHaveLength(0);
  });
});
describe("live API boundary", () => {
  it("rejects cross-origin paths and preserves HTTP 409", async () => {
    expect(() => createLiveApi("https://example.com")).toThrow(OpsError);
    expect(() => createLiveApi("//example.com")).toThrow(OpsError);
    const fetcher = vi.fn().mockResolvedValue({ ok: false, status: 409 });
    vi.stubGlobal("fetch", fetcher);
    try {
      await expect(
        createLiveApi("/api/ops").decide("a/b", { decision: "approved" }),
      ).rejects.toMatchObject({ status: 409 });
      expect(fetcher.mock.calls[0][0]).toBe(
        "/api/ops/approvals/a%2Fb/decision",
      );
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal("crypto", webcrypto);
    }
  });
});

describe("authenticated Ops live adapter", () => {
  it("sends a fresh bearer token and replay idempotency key without webhook secrets", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ events: [], approvals: [], audit_logs: [] }) });
    vi.stubGlobal("fetch", fetcher);
    const getToken = vi.fn().mockResolvedValue("session-test-value");
    try {
      const api = createLiveApi("/api/ops", getToken);
      await api.ingest(fixtures[0]);
      await api.list();
      expect(getToken).toHaveBeenCalledTimes(2);
      expect(fetcher.mock.calls[0][0]).toBe("/api/ops/invoices/replay");
      expect(fetcher.mock.calls[0][1].headers.Authorization).toBe("Bearer session-test-value");
      expect(fetcher.mock.calls[0][1].headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
      expect(fetcher.mock.calls[0][1].headers["x-gysm-signature-256"]).toBeUndefined();
    } finally { vi.unstubAllGlobals(); vi.stubGlobal("crypto", webcrypto); }
  });
  it("fails closed before fetching when no Clerk session exists", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    try {
      await expect(createLiveApi("/api/ops", async () => null).list()).rejects.toMatchObject({ status: 401 });
      expect(fetcher).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); vi.stubGlobal("crypto", webcrypto); }
  });
});

describe("Live API session timeout", () => {
  it("times out a stalled token provider without making an API request", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    try {
      const request = createLiveApi("/api/ops", () => new Promise(() => {})).list();
      const result = expect(request).rejects.toMatchObject({ status: 408 });
      await vi.advanceTimersByTimeAsync(15000);
      await result;
      expect(fetcher).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); vi.unstubAllGlobals(); vi.stubGlobal("crypto", webcrypto); }
  });
});
