import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { createApp } from './ops-application';

// One Nest app and pool per warm Next function. A failed cold start can retry;
// never listen on a port or create an application per incoming request.
let initialization: Promise<INestApplication> | undefined;
async function application() {
  if (!initialization) {
    initialization = (async () => {
      const app = await createApp({ logger:false });
      try { await app.init(); return app; }
      catch (error) { await app.close(); throw error; }
    })().catch(error => { initialization=undefined; throw error; });
  }
  return initialization;
}
// Express swaps req/res onto its own prototypes, which extend Node's http
// classes. Cloudflare's adapter supplies its own req/res classes, so point
// Express at those instead. On Node the prototypes already match: no-op.
function alignPrototypes(express: any, req: IncomingMessage, res: ServerResponse) {
  for (const [root, message] of [[express.request, req], [express.response, res]]) {
    const base = Object.getPrototypeOf(root);
    const native = Object.getPrototypeOf(message);
    if (Object.getPrototypeOf(base) !== native && !base.isPrototypeOf(message)) Object.setPrototypeOf(base, native);
  }
  // It also has no readable socket, which makes the JSON parser skip the body and
  // leaves nothing to verify webhook signatures against. The body is buffered.
  if (req.readable && !req.socket)
    Object.defineProperty(req, 'socket', { configurable:true, value:{ readable:true, encrypted:true, remoteAddress:(req as any).ip } });
}
export async function handleOpsRequest(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await application();
    const express = app.getHttpAdapter().getInstance();
    alignPrototypes(express,req,res);
    await new Promise<void>((resolve,reject) => {
      const done = () => { res.off('finish',done); res.off('close',done); resolve(); };
      res.once('finish',done);
      res.once('close',done);
      try { express(req,res); }
      catch (error) { res.off('finish',done); res.off('close',done); reject(error); }
    });
  } catch {
    if (!res.headersSent) {
      res.writeHead(503, { 'Content-Type':'application/json', 'Cache-Control':'private, no-store' });
      res.end(JSON.stringify({ statusCode:503,message:'Ops service unavailable' }));
    } else if (!res.writableEnded) res.end();
  }
}
