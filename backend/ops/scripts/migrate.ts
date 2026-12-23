import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

async function main() {
  const connectionString = process.env.DATABASE_URL_UNPOOLED;
  if (!connectionString) throw new Error('DATABASE_URL_UNPOOLED is required for migrations');
  if (new URL(connectionString).hostname.includes('-pooler.')) throw new Error('Migrations require an unpooled URL');
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('gysm-ops-migration',0))");
    await client.query(readFileSync(resolve(__dirname, '../migrations/001_ops.sql'), 'utf8'));
    await client.query('COMMIT');
    console.log('Ops migration applied. Configure gysm_app LOGIN and its password securely in Neon.');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { await client.end(); }
}
main().catch(() => { console.error('Ops migration failed; no changes committed. Inspect the database privately.'); process.exitCode = 1; });
