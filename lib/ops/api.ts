import { evaluateInvoice } from "./tax";
import { GENESIS, makeEntry } from "./audit";
import type { Decision, Invoice, OpsApi, Snapshot } from "./types";
export class OpsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
/** Isolated per workspace. Serialized writes model an atomic DB transaction + row lock. */
export function createMockApi(): OpsApi {
  let state: Snapshot = { events: [], approvals: [], audit_logs: [] };
  let queue: Promise<unknown> = Promise.resolve();
  const snapshot = () => structuredClone(state);
  const transact = (
    work: (next: Snapshot) => Promise<void>,
  ): Promise<Snapshot> => {
    const result = queue.then(async () => {
      const next = snapshot();
      await work(next);
      state = next; // commit only after the entire audit append succeeds
      return snapshot();
    });
    queue = result.catch(() => undefined);
    return result;
  };
  const tenant_id = "00000000-0000-4000-8000-000000000001";
  async function audit(
    next: Snapshot,
    action: string,
    target_ref: string,
    payload: unknown,
    actor: string,
  ) {
    next.audit_logs.push(
      await makeEntry({
        id: crypto.randomUUID(),
        tenant_id,
        created_at: new Date().toISOString(),
        action,
        actor,
        target_ref,
        payload,
        prev_hash: next.audit_logs.at(-1)?.entry_hash || GENESIS,
      }),
    );
  }
  return {
    list: async () => {
      await queue;
      return snapshot();
    },
    ingest: (invoice) =>
      transact(async (next) => {
        const tax = evaluateInvoice(invoice);
        const id = crypto.randomUUID();
        next.events.unshift({
          id,
          tenant_id,
          invoice: structuredClone(invoice),
          tax,
          status: tax.requires_approval ? "pending" : "verified",
          created_at: new Date().toISOString(),
        });
        await audit(
          next,
          "invoice.ingested",
          id,
          { invoice, tax },
          "ingestion-simulator",
        );
        if (tax.requires_approval) {
          const request = {
            id: crypto.randomUUID(),
            tenant_id,
            ingestion_event_id: id,
            status: "pending" as const,
          };
          next.approvals.unshift(request);
          await audit(
            next,
            "approval.requested",
            request.id,
            { ingestion_event_id: id },
            "tax-engine",
          );
        } else
          await audit(
            next,
            "invoice.verified",
            id,
            { total_fils: tax.total_fils },
            "tax-engine",
          );
      }),
    decide: (id, decision) =>
      transact(async (next) => {
        const request = next.approvals.find((row) => row.id === id);
        if (!request) throw new OpsError(404, "Not found");
        if (request.status !== "pending")
          throw new OpsError(409, "Already decided");
        if (
          !["approved", "rejected"].includes(decision.decision) ||
          (decision.reason?.length || 0) > 500
        )
          throw new OpsError(422, "Invalid decision");
        const event = next.events.find(
          (row) => row.id === request.ingestion_event_id,
        )!;
        request.status = decision.decision;
        request.reason = decision.reason?.trim() || "";
        request.decided_at = new Date().toISOString();
        event.status = decision.decision;
        await audit(
          next,
          `approval.${decision.decision}`,
          id,
          { ...decision, ingestion_event_id: event.id },
          "demo-ceo",
        );
      }),
  };
}
/** No credentials in the browser config. Backend must authenticate the session and resolve tenant server-side. */
export function createLiveApi(base: string, getToken?: () => Promise<string | null>): OpsApi {
  const root = base.trim().replace(/\/$/, "");
  if (!root.startsWith("/") || root.startsWith("//") || /[?#\\]/.test(root))
    throw new OpsError(422, "Use a same-origin API path");
  async function request(
    path: string,
    body?: Invoice | Decision,
  ): Promise<Snapshot> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const token = await Promise.race([
      Promise.resolve().then(() => getToken?.()),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new OpsError(408, "Session lookup timed out")), 15000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (getToken && !token) throw new OpsError(401, "Sign in to use Live API Mode");
    const response = await fetch(`${root}${path}`, {
      method: body ? "POST" : "GET",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(path === "/invoices/replay" ? { "Idempotency-Key": crypto.randomUUID() } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new OpsError(response.status, "API request failed");
    const data = await response.json();
    if (
      !Array.isArray(data.events) ||
      !Array.isArray(data.approvals) ||
      !Array.isArray(data.audit_logs)
    )
      throw new OpsError(502, "Invalid API response");
    return data;
  }
  return {
    ingest: (invoice) => request("/invoices/replay", invoice),
    list: () => request("/approvals"),
    decide: (id, decision) =>
      request(`/approvals/${encodeURIComponent(id)}/decision`, decision),
  };
}
