import 'reflect-metadata';
import { Body, Controller, Get, Post, Param, Req, Res, Inject, Module, ForbiddenException, UnprocessableEntityException, HttpException, Catch, type ExceptionFilter, type ArgumentsHost, type RawBodyRequest, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import type { Request, Response } from 'express';
import { OpsStore, type Identity } from './store';
import { browserIdentity, verifyWebhook } from './security';
import { decisionDto, invoiceDto, uuid } from './validation';
import { allowedOrigins } from './config';
const IDENTITY = Symbol('identity');
type Authenticator = (req: Request) => Promise<Identity>;
@Controller('api/ops')
class OpsController {
  constructor(@Inject(OpsStore) private readonly store: OpsStore, @Inject(IDENTITY) private readonly identity: Authenticator) {}
  @Get('health') health() { return { service:'gysm-ops', status:'running', database:'not checked' }; }
  @Get('approvals') async list(@Req() req: Request, @Res({ passthrough:true }) res: Response) {
    res.setHeader('Cache-Control','private, no-store');
    return this.store.list(await this.identity(req));
  }
  @Post('invoices/replay') async replay(@Req() req: Request, @Body() body: unknown) {
    const identity = await this.identity(req);
    return this.store.ingest(identity,invoiceDto(body),uuid(req.headers['idempotency-key']));
  }
  @Post('approvals/:id/decision') async decide(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const identity = await this.identity(req);
    if (!identity.ceo) throw new ForbiddenException('CEO permission required');
    return this.store.decide(identity,uuid(id),decisionDto(body));
  }
  @Post('webhooks/invoice') async webhook(@Req() req: RawBodyRequest<Request>, @Body() body: any) {
    verifyWebhook(req.rawBody, typeof req.headers['x-gysm-signature-256'] === 'string' ? req.headers['x-gysm-signature-256'] : undefined);
    // Timestamp and tenant are covered by the signature, not unsigned headers.
    if (!body || typeof body.timestamp !== 'string' || !Number.isFinite(Date.parse(body.timestamp)) || Math.abs(Date.now()-Date.parse(body.timestamp)) > 300000) throw new UnprocessableEntityException('Expired webhook');
    const snapshot = await this.store.ingest({ tenant:uuid(body.tenant_id),actor:'signed-webhook',ceo:false },invoiceDto(body.invoice),uuid(body.idempotency_key));
    // Do not disclose a tenant's ledger in the response to an intake provider.
    return { accepted:true, audit_entries:snapshot.audit_logs.length };
  }
}
@Catch()
class SafeErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus() : 503;
    res.status(status).json({ statusCode:status, message: error instanceof HttpException ? error.message : 'Ops service unavailable' });
  }
}
type AppOptions = { store?: OpsStore; identity?: Authenticator; logger?: false };
export function createModule(options: AppOptions = {}) {
  @Module({ controllers:[OpsController], providers:[{ provide:OpsStore,useValue:options.store || new OpsStore() },{ provide:IDENTITY,useValue:options.identity || browserIdentity }] })
  class AppModule {}
  return AppModule;
}
export function configureApp(app: INestApplication) {
  // Limit input before JSON parsing, retaining EXACT bytes for HMAC verification.
  app.use(json({ limit:'128kb', verify:(req: any,_res,buf) => { req.rawBody=Buffer.from(buf); } }));
  const origins = allowedOrigins();
  app.enableCors({ origin:origins, methods:['GET','POST','OPTIONS'], allowedHeaders:['Authorization','Content-Type','Idempotency-Key'], credentials:false });
  app.use((_req: Request,res: Response,next: () => void) => { res.setHeader('Cache-Control','private, no-store'); next(); });
  app.useGlobalFilters(new SafeErrors());
  return app;
}

export async function createApp(options: AppOptions = {}) {
  const app = await NestFactory.create(createModule(options), { rawBody:true, bodyParser:false, logger:options.logger });
  return configureApp(app);
}
