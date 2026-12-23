export function runtimeDatabaseUrl(): string {
  const value = process.env.OPS_DATABASE_URL;
  if (!value) throw new Error('OPS_DATABASE_URL is required');
  const url = new URL(value);
  if (decodeURIComponent(url.username) !== 'gysm_app' || !url.hostname.includes('-pooler.') || !url.hostname.endsWith('.neon.tech') || !['require','verify-full'].includes(url.searchParams.get('sslmode') || ''))
    throw new Error('OPS_DATABASE_URL must use gysm_app on a Neon pooled endpoint');
  return value;
}
export function allowedOrigins(): string[] {
  // Vercel system origins come from the deployment, never from a request Host header.
  const values = Array.from(new Set([
    ...(process.env.ALLOWED_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean),
    ...[process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
      .filter((v): v is string => !!v).map(v => `https://${v}`),
  ]));
  if (!values.length || values.some(value => {
    try { const u = new URL(value); return u.origin !== value || (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === 'localhost')); }
    catch { return true; }
  })) throw new Error('ALLOWED_ORIGIN must contain explicit frontend origins');
  return values;
}
