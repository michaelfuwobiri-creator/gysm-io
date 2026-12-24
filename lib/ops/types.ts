import type { TaxInput, TaxResult } from "./tax";
export type Locale = "en" | "ar";
export type Copy = Record<Locale, string>;
export type Status = "pending" | "verified" | "approved" | "rejected";
export type Source = "whatsapp" | "voice" | "pdf";
export interface Invoice extends TaxInput {
  fixture_id: string;
  supplier: Copy;
  description: Copy;
  transcript: Copy;
  source: Source;
}
export interface IngestionEvent {
  id: string;
  tenant_id: string;
  invoice: Invoice;
  tax: TaxResult;
  status: Status;
  created_at: string;
}
export interface Approval {
  id: string;
  tenant_id: string;
  ingestion_event_id: string;
  status: "pending" | "approved" | "rejected";
  reason?: string;
  decided_at?: string;
}
export interface AuditEntry {
  id: string;
  tenant_id: string;
  created_at: string;
  action: string;
  actor: string;
  target_ref: string;
  payload: unknown;
  payload_hash: string;
  prev_hash: string;
  entry_hash: string;
}
export interface Snapshot {
  events: IngestionEvent[];
  approvals: Approval[];
  audit_logs: AuditEntry[];
}
export interface Decision {
  decision: "approved" | "rejected";
  reason?: string;
}
export interface OpsApi {
  ingest(invoice: Invoice): Promise<Snapshot>;
  list(): Promise<Snapshot>;
  decide(id: string, decision: Decision): Promise<Snapshot>;
}
