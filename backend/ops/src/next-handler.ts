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
export async function handleOpsRequest(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await application();
    await new Promise<void>((resolve,reject) => {
      const done = () => { res.off('finish',done); res.off('close',done); resolve(); };
      res.once('finish',done);
      res.once('close',done);
      try { app.getHttpAdapter().getInstance()(req,res); }
      catch (error) { res.off('finish',done); res.off('close',done); reject(error); }
    });
  } catch {
    if (!res.headersSent) {
      res.writeHead(503, { 'Content-Type':'application/json', 'Cache-Control':'private, no-store' });
      res.end(JSON.stringify({ statusCode:503,message:'Ops service unavailable' }));
    } else if (!res.writableEnded) res.end();
  }
}
