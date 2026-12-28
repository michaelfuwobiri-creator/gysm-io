// True when running on Cloudflare Workers rather than Node (Vercel, local, tests).
export function onWorkers(): boolean {
  return (globalThis as any).navigator?.userAgent === "Cloudflare-Workers";
}
