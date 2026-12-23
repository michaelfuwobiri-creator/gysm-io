import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { OpsStore, type Identity } from '../src/store';
import { createApp } from '../src/ops-application';
import { browserIdentity } from '../src/security';
import { runtimeDatabaseUrl } from '../src/config';
import { fixtures } from '../../../lib/ops/fixtures';
import { verifyChain } from '../../../lib/ops/audit';

// Intentionally require an isolated local PostgreSQL cluster, not any Neon branch.
for (const name of ['OPS_TEST_ADMIN_URL','OPS_TEST_RUNTIME_URL']) {
  if (!['localhost','127.0.0.1'].includes(new URL(process.env[name] || '').hostname)) throw new Error('Tests require an isolated localhost database');
}
const admin = new Pool({ connectionString:process.env.OPS_TEST_ADMIN_URL });
const runtime = new Pool({ connectionString:process.env.OPS_TEST_RUNTIME_URL,max:4 });
const store = new OpsStore(runtime);
const tenantA = randomUUID(), tenantB = randomUUID();
const a: Identity = { subject:'user_test_a',actor:'user_test_a',ceo:true };
const b: Identity = { subject:'org_test_b',actor:'user_test_b',ceo:true };
let app: Awaited<ReturnType<typeof createApp>>, base: string;
const key = randomBytes(40).toString('hex');
before(async () => {
  const sql=readFileSync(resolve(__dirname,'../migrations/001_ops.sql'),'utf8');
  // Existing application objects with colliding names must remain untouched.
  await admin.query(`CREATE TABLE public.tenants (id text PRIMARY KEY, marker text);
    INSERT INTO public.tenants VALUES ('existing','production-sentinel');
    CREATE TABLE public.audit_logs (message text);
    INSERT INTO public.audit_logs VALUES ('preserve me');`);
  await admin.query(sql);
  await admin.query(sql); // migration is repeatable
  await admin.query('ALTER ROLE gysm_app LOGIN');
  await admin.query('INSERT INTO ops.tenants (id,auth_subject,name) VALUES ($1,$2,$3),($4,$5,$6)',[tenantA,a.subject,'A',tenantB,b.subject,'B']);
  process.env.ALLOWED_ORIGIN='http://localhost:3000';
  process.env.GYSM_WEBHOOK_SECRET=key;
  app=await createApp({ store, logger:false, identity:async req => {
    if (req.headers.authorization === 'Bearer test-a') return a;
    // Use the actual authenticator for anonymous/invalid bearer requests.
    return browserIdentity(req);
  } });
  await app.listen(0,'127.0.0.1');
  base=await app.getUrl();
});
after(async () => { await app?.close(); await runtime.end(); await admin.end(); });

test('transaction-scoped RLS isolates tenants and resets reused connections', async () => {
  const snapshot = await store.ingest(a,fixtures[0],randomUUID());
  assert.equal(snapshot.events.length,1);
  assert.ok(await verifyChain(snapshot.audit_logs));
  assert.equal((await store.list(b)).events.length,0);
  assert.equal((await runtime.query('SELECT * FROM ops.ingestion_events')).rows.length,0);
  const leaked=await store.transaction(b,async client => client.query('SELECT * FROM ops.ingestion_events WHERE tenant_id=$1',[tenantA]));
  assert.equal(leaked.rows.length,0);
  await assert.rejects(store.transaction(b,async client => {
    await client.query('INSERT INTO ops.generated_apps (tenant_id,id,ingestion_event_id,kind,config) VALUES ($1,$2,$3,$4,$5)',[tenantA,randomUUID(),snapshot.events[0].id,'supplier_verification',{}]);
  }));
});
test('idempotent concurrent intake appends a single unbroken chain', async () => {
  const id=randomUUID();
  const before=await store.list(a);
  await Promise.all(Array.from({length:4},() => store.ingest(a,fixtures[0],id)));
  const after=await store.list(a);
  assert.equal(after.events.length,before.events.length+1);
  assert.equal(after.audit_logs.length,before.audit_logs.length+2);
  assert.ok(await verifyChain(after.audit_logs));
  await assert.rejects(store.ingest(a,fixtures[1],id),{ status:409 });
});
test('concurrent decisions commit once; loser is 409 without an audit append', async () => {
  const before=await store.list(a), approval=before.approvals[0];
  const results=await Promise.allSettled([store.decide(a,approval.id,{decision:'approved'}),store.decide(a,approval.id,{decision:'rejected'})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((results.find(r=>r.status==='rejected') as PromiseRejectedResult).reason.status,409);
  const after=await store.list(a);
  assert.equal(after.audit_logs.length,before.audit_logs.length+1);
  assert.ok(await verifyChain(after.audit_logs));
  await assert.rejects(store.decide(b,approval.id,{decision:'approved'}),{status:404});
  assert.throws(() => store.decide({...a,ceo:false},approval.id,{decision:'approved'}),{status:403});
});
test('audit permissions and triggers reject UPDATE, DELETE and TRUNCATE', async () => {
  for (const sql of ['UPDATE ops.audit_logs SET actor=actor','DELETE FROM ops.audit_logs','TRUNCATE ops.audit_logs']) await assert.rejects(runtime.query(sql));
  await assert.rejects(admin.query('UPDATE ops.audit_logs SET actor=actor'));
  assert.ok(await verifyChain((await store.list(a)).audit_logs));
});
test('rollback leaves neither ledger nor audit changes', async () => {
  await assert.rejects(store.transaction(a,async (client,tenant) => {
    await client.query('INSERT INTO ops.ingestion_events (tenant_id,id,source,invoice,tax,status,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7)',[tenant,randomUUID(),'pdf',{}, {},'verified',randomUUID()]);
    throw new Error('simulated downstream failure');
  }));
  assert.equal((await store.list(a)).events.some(e=>!e.invoice.fixture_id),false);
});
test('HTTP snapshot verifies with the frontend verifier; anonymous and invalid input are rejected',async () => {
  assert.equal((await fetch(`${base}/api/ops/approvals`)).status,401);
  const res=await fetch(`${base}/api/ops/snapshot`,{headers:{Authorization:'Bearer test-a'}});
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control') || '',/no-store/);
  assert.ok(await verifyChain((await res.json()).audit_logs));
  const replay=await fetch(`${base}/api/ops/invoices/replay`,{method:'POST',headers:{Authorization:'Bearer test-a','Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({...fixtures[0],tenant_id:tenantB})});
  assert.equal(replay.status,422);
});
test('signed webhook roundtrip persists hashes and rejects signature changes and expired deliveries',async () => {
  const body=JSON.stringify({tenant_id:tenantB,timestamp:new Date().toISOString(),idempotency_key:randomUUID(),invoice:fixtures[0]});
  const headers={'Content-Type':'application/json','x-gysm-signature-256':`sha256=${createHmac('sha256',key).update(body).digest('hex')}`};
  assert.equal((await fetch(`${base}/api/ops/webhooks/invoice`,{method:'POST',headers,body})).status,202);
  assert.equal((await fetch(`${base}/api/ops/webhooks/invoice`,{method:'POST',headers,body})).status,202);
  assert.equal((await fetch(`${base}/api/ops/webhooks/invoice`,{method:'POST',headers,body:body+' '})).status,401);
  const expired=JSON.stringify({tenant_id:tenantB,timestamp:'2000-01-01T00:00:00Z',idempotency_key:randomUUID(),invoice:fixtures[0]});
  assert.equal((await fetch(`${base}/api/ops/webhooks/invoice`,{method:'POST',headers:{...headers,'x-gysm-signature-256':`sha256=${createHmac('sha256',key).update(expired).digest('hex')}`},body:expired})).status,422);
  const snapshot=await store.list(b);
  assert.equal(snapshot.events.length,1);
  assert.ok(await verifyChain(snapshot.audit_logs));
});
test('runtime never accepts an owner or direct migration connection', () => {
  const old=process.env.OPS_DATABASE_URL;
  try {
    process.env.OPS_DATABASE_URL='postgresql://owner@invalid-pooler.neon.tech/db';
    assert.throws(runtimeDatabaseUrl);
    process.env.OPS_DATABASE_URL='postgresql://gysm_app@invalid.neon.tech/db';
    assert.throws(runtimeDatabaseUrl);
  } finally { if(old) process.env.OPS_DATABASE_URL=old; else delete process.env.OPS_DATABASE_URL; }
});

test('shared-database migration leaves public application tables and data unchanged', async () => {
  assert.deepEqual((await admin.query('SELECT * FROM public.tenants')).rows, [{id:'existing',marker:'production-sentinel'}]);
  assert.deepEqual((await admin.query('SELECT * FROM public.audit_logs')).rows, [{message:'preserve me'}]);
  const rls = await admin.query("SELECT relrowsecurity FROM pg_class WHERE oid='public.tenants'::regclass");
  assert.equal(rls.rows[0].relrowsecurity,false);
  await assert.rejects(runtime.query('SELECT * FROM public.tenants'));
});

test('Ops credentials never fall back to shared owner DATABASE_URL', () => {
  const previous = process.env.OPS_DATABASE_URL;
  const owner = process.env.DATABASE_URL;
  try {
    delete process.env.OPS_DATABASE_URL;
    process.env.DATABASE_URL='postgresql://owner@invalid-pooler.neon.tech/db?sslmode=require';
    assert.throws(runtimeDatabaseUrl, /OPS_DATABASE_URL is required/);
  } finally {
    if (previous) process.env.OPS_DATABASE_URL=previous; else delete process.env.OPS_DATABASE_URL;
    if (owner) process.env.DATABASE_URL=owner; else delete process.env.DATABASE_URL;
  }
});

test('embedded Next Node adapter handles concurrent requests without listening itself', async () => {
  const { createServer } = await import('node:http');
  const { handleOpsRequest } = await import('../src/next-handler');
  const server = createServer((req,res) => { void handleOpsRequest(req,res); });
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  const port = (server.address() as {port:number}).port;
  try {
    const results = await Promise.all(Array.from({length:3},() => fetch(`http://127.0.0.1:${port}/api/ops/health`)));
    for (const res of results) {
      assert.equal(res.status,200);
      assert.equal((await res.json()).service,'gysm-ops');
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/ops/approvals`)).status,401);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/not-ops`)).status,404);
  } finally { await new Promise<void>((resolve,reject) => server.close(error => error ? reject(error) : resolve())); }
});

test('master-spec reads filter only the authenticated tenant and return items', async () => {
  const headers={Authorization:'Bearer test-a'};
  const pending=await fetch(`${base}/api/ops/approvals?tenant_id=${tenantA}&status=pending`,{headers});
  assert.equal(pending.status,200);
  const result=await pending.json();
  assert.deepEqual(Object.keys(result),['items']);
  assert.ok(result.items.every((row: any) => row.status==='pending' && row.tenant_id===tenantA));
  const audit=await fetch(`${base}/api/ops/audit-logs?tenant_id=${tenantA}`,{headers});
  assert.equal(audit.status,200);
  assert.ok(await verifyChain((await audit.json()).items));
  assert.equal((await fetch(`${base}/api/ops/approvals?tenant_id=${tenantB}`,{headers})).status,403);
  assert.equal((await fetch(`${base}/api/ops/audit-logs?tenant_id=${tenantB}`,{headers})).status,403);
  assert.equal((await fetch(`${base}/api/ops/approvals?status=unknown`,{headers})).status,422);
  assert.equal((await fetch(`${base}/api/ops/audit-logs?tenant_id=bad`,{headers})).status,422);
  assert.equal((await fetch(`${base}/api/ops/audit-logs`)).status,401);
});
test('HTTP decision returns 200 once and duplicate is 409 without audit growth', async () => {
  const before=await store.ingest(a,fixtures[0],randomUUID());
  const approval=before.approvals.find(row => row.status==='pending')!;
  const options={method:'POST',headers:{Authorization:'Bearer test-a','Content-Type':'application/json'},body:JSON.stringify({decision:'approved'})};
  const response=await fetch(`${base}/api/ops/approvals/${approval.id}/decision`,options);
  assert.equal(response.status,200);
  const decided=await response.json();
  assert.ok(await verifyChain(decided.audit_logs));
  const duplicate=await fetch(`${base}/api/ops/approvals/${approval.id}/decision`,options);
  assert.equal(duplicate.status,409);
  assert.equal((await store.list(a)).audit_logs.length,decided.audit_logs.length);
});
