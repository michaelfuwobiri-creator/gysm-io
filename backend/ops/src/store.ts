import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { GENESIS, makeEntry, verifyChain } from '../../../lib/ops/audit';
import { evaluateInvoice } from '../../../lib/ops/tax';
import type { AuditEntry, Decision, Invoice, Snapshot } from '../../../lib/ops/types';
import { runtimeDatabaseUrl } from './config';
export type Identity = { subject: string; actor: string; ceo: boolean } | { tenant: string; actor: string; ceo: false };
const auditColumns = 'id, tenant_id, created_at, action, actor, target_ref, payload, payload_hash, prev_hash, entry_hash';
const dated = (row: any) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null).map(([k,v]) => [k, v instanceof Date ? v.toISOString() : v]));
const onWorkers = () => (globalThis as any).navigator?.userAgent === 'Cloudflare-Workers';
export class OpsStore {
  private pool?: Pool;
  constructor(pool?: Pool) { this.pool = pool; }
  private database() {
    if (this.pool) return this.pool;
    const options = { connectionString: runtimeDatabaseUrl(), max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 };
    // Cloudflare Workers forbid using a socket opened by another request, so
    // take a single-use pool per transaction there. Neon's pooler does the reuse.
    if (onWorkers()) return new Pool({ ...options, max: 1, maxUses: 1 });
    return this.pool = new Pool(options);
  }
  async transaction<T>(identity: Identity, work: (client: PoolClient, tenant: string) => Promise<T>): Promise<T> {
    const client = await this.database().connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL statement_timeout = '10000ms'");
      await client.query("SET LOCAL lock_timeout = '5000ms'");
      const { rows: [role] } = await client.query(`SELECT current_user AS name, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole,
        EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid) AS memberships,
        EXISTS (SELECT FROM pg_class WHERE relowner=pg_roles.oid AND relnamespace='ops'::regnamespace) AS owns
        FROM pg_roles WHERE rolname=current_user`);
      if (role?.name !== 'gysm_app' || role.rolsuper || role.rolbypassrls || role.rolcreatedb || role.rolcreaterole || role.memberships || role.owns)
        throw new ServiceUnavailableException('Restricted database role required');
      let tenant: string;
      if ('subject' in identity) {
        await client.query("SELECT set_config('app.auth_subject',$1,true)", [identity.subject]);
        const result = await client.query('SELECT id FROM ops.tenants WHERE auth_subject=$1', [identity.subject]);
        if (!result.rows.length) throw new NotFoundException('Ops tenant is not provisioned');
        tenant = result.rows[0].id;
      } else tenant = identity.tenant;
      await client.query("SELECT set_config('app.current_tenant',$1,true)", [tenant]);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [tenant]);
      if (!(await client.query('SELECT id FROM ops.tenants WHERE id=$1 FOR UPDATE', [tenant])).rows.length) throw new NotFoundException('Tenant not found');
      const value = await work(client, tenant);
      await client.query('COMMIT');
      return value;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  private async snapshot(client: PoolClient, tenant: string): Promise<Snapshot> {
    const events = (await client.query('SELECT id,tenant_id,invoice,tax,status,created_at FROM ops.ingestion_events WHERE tenant_id=$1 ORDER BY created_at DESC,id', [tenant])).rows.map(dated);
    const approvals = (await client.query('SELECT id,tenant_id,ingestion_event_id,status,reason,decided_at FROM ops.approval_requests WHERE tenant_id=$1 ORDER BY id', [tenant])).rows.map(dated);
    const audit_logs = (await client.query(`SELECT ${auditColumns} FROM ops.audit_logs WHERE tenant_id=$1 ORDER BY seq`, [tenant])).rows.map(dated) as unknown as AuditEntry[];
    if (!await verifyChain(audit_logs)) throw new ServiceUnavailableException('Audit chain verification failed');
    return { events, approvals, audit_logs } as unknown as Snapshot;
  }
  private async append(client: PoolClient, tenant: string, action: string, target_ref: string, payload: unknown, actor: string) {
    const head = (await client.query('SELECT entry_hash FROM ops.audit_logs WHERE tenant_id=$1 ORDER BY seq DESC LIMIT 1', [tenant])).rows[0];
    const entry = await makeEntry({ id: randomUUID(), tenant_id: tenant, created_at: new Date().toISOString(), action, actor, target_ref, payload, prev_hash: head?.entry_hash || GENESIS });
    await client.query(`INSERT INTO ops.audit_logs (${auditColumns}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [entry.id, tenant, entry.created_at, action, actor, target_ref, payload, entry.payload_hash, entry.prev_hash, entry.entry_hash]);
  }
  list(identity: Identity, requestedTenant?: string) {
    return this.transaction(identity, (client, tenant) => {
      // Query filters never select the RLS context or confer membership.
      if (requestedTenant && requestedTenant.toLowerCase() !== tenant.toLowerCase()) throw new ForbiddenException('Tenant not authorized');
      return this.snapshot(client, tenant);
    });
  }
  ingest(identity: Identity, invoice: Invoice, key: string) {
    return this.transaction(identity, async (client, tenant) => {
      const existing = (await client.query('SELECT invoice FROM ops.ingestion_events WHERE tenant_id=$1 AND idempotency_key=$2', [tenant,key])).rows[0];
      if (existing) {
        const { canonical } = await import('../../../lib/ops/audit');
        if (canonical(existing.invoice) !== canonical(invoice)) throw new ConflictException('Idempotency key reused with different invoice');
        return this.snapshot(client,tenant);
      }
      const tax = evaluateInvoice(invoice), id = randomUUID();
      await client.query('INSERT INTO ops.ingestion_events (tenant_id,id,source,invoice,tax,status,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tenant,id,invoice.source,invoice,tax,tax.requires_approval ? 'pending' : 'verified',key]);
      await this.append(client,tenant,'invoice.ingested',id,{ invoice,tax },identity.actor);
      if (tax.requires_approval) {
        const approval = randomUUID();
        await client.query('INSERT INTO ops.approval_requests (tenant_id,id,ingestion_event_id) VALUES ($1,$2,$3)', [tenant,approval,id]);
        await this.append(client,tenant,'approval.requested',approval,{ ingestion_event_id:id },'tax-engine');
      } else await this.append(client,tenant,'invoice.verified',id,{ total_fils: tax.total_fils },'tax-engine');
      await client.query('INSERT INTO ops.generated_apps (tenant_id,id,ingestion_event_id,kind,config) VALUES ($1,$2,$3,$4,$5)', [tenant,randomUUID(),id,'supplier_verification',{ published:false }]);
      return this.snapshot(client,tenant);
    });
  }
  decide(identity: Identity, id: string, decision: Decision) {
    if (!identity.ceo) throw new ForbiddenException('CEO permission required');
    return this.transaction(identity, async (client,tenant) => {
      const request = (await client.query('SELECT * FROM ops.approval_requests WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenant,id])).rows[0];
      if (!request) throw new NotFoundException();
      if (request.status !== 'pending') throw new ConflictException('Already decided');
      await client.query("UPDATE ops.approval_requests SET status=$3,reason=$4,decided_at=$5,decided_by=$6 WHERE tenant_id=$1 AND id=$2 AND status='pending'",[tenant,id,decision.decision,decision.reason || '',new Date().toISOString(),identity.actor]);
      await client.query('UPDATE ops.ingestion_events SET status=$3 WHERE tenant_id=$1 AND id=$2',[tenant,request.ingestion_event_id,decision.decision]);
      await this.append(client,tenant,`approval.${decision.decision}`,id,{ ...decision, ingestion_event_id:request.ingestion_event_id },identity.actor);
      return this.snapshot(client,tenant);
    });
  }
}
