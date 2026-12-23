export function runtimeDatabaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error('DATABASE_URL is required');
  const url = new URL(value);
  if (decodeURIComponent(url.username) !== 'gysm_app' || !url.hostname.includes('-pooler.') || !url.hostname.endsWith('.neon.tech') || !['require','verify-full'].includes(url.searchParams.get('sslmode') || ''))
    throw new Error('DATABASE_URL must use gysm_app on a Neon pooled endpoint');
  return value;
}
export function allowedOrigins(): string[] {
  const values = (process.env.ALLOWED_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!values.length || values.some(value => {
    try { const u = new URL(value); return u.origin !== value || (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === 'localhost')); }
    catch { return true; }
  })) throw new Error('ALLOWED_ORIGIN must contain explicit frontend origins');
  return values;
}
