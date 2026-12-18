import type { AuditEntry } from "./types";
export const GENESIS = "0".repeat(64);
/** Canonical key order is shared with the future Node backend. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .filter((k) => (value as any)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical((value as any)[k])}`)
    .join(",")}}`;
}
export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function makeEntry(
  fields: Omit<AuditEntry, "payload_hash" | "entry_hash">,
): Promise<AuditEntry> {
  const payload_hash = await sha256(canonical(fields.payload));
  const { payload, ...metadata } = fields;
  const entry_hash = await sha256(canonical({ ...metadata, payload_hash }));
  return Object.freeze({ ...fields, payload_hash, entry_hash });
}
export async function verifyChain(entries: AuditEntry[]): Promise<boolean> {
  let previous = GENESIS;
  for (const entry of entries) {
    if (entry.prev_hash !== previous) return false;
    const { payload_hash, entry_hash, ...fields } = entry;
    const expected = await makeEntry(fields);
    if (
      expected.payload_hash !== payload_hash ||
      expected.entry_hash !== entry_hash
    )
      return false;
    previous = entry_hash;
  }
  return true;
}
