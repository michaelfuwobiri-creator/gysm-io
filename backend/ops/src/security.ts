import { createHmac, timingSafeEqual } from 'node:crypto';
import { verifyToken } from '@clerk/backend';
import { ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { allowedOrigins } from './config';
import type { Identity } from './store';
export async function browserIdentity(req: Request): Promise<Identity> {
  // Only explicit bearer auth is accepted, never cookies or caller tenant/role headers.
  // The browser sends a fresh Clerk session token; this also avoids cookie CSRF.
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new UnauthorizedException();
  if (!process.env.CLERK_SECRET_KEY && !process.env.CLERK_JWT_KEY) throw new ServiceUnavailableException('Clerk verification is not configured');
  const origins = allowedOrigins();
  if (req.headers.origin && !origins.includes(req.headers.origin)) throw new ForbiddenException('Origin not allowed');
  let claims;
  try { claims = await verifyToken(token, { secretKey:process.env.CLERK_SECRET_KEY, jwtKey:process.env.CLERK_JWT_KEY, authorizedParties:origins }); }
  catch { throw new UnauthorizedException(); }
  if (!claims.sub || !claims.sid || typeof claims.azp !== 'string' || !origins.includes(claims.azp)) throw new UnauthorizedException();
  const organization = claims.o as { id?:unknown; rol?:unknown } | undefined;
  const orgValue = organization?.id || claims.org_id;
  const roleValue = organization?.rol || claims.org_role;
  const org = typeof orgValue === 'string' ? orgValue : undefined;
  const role = typeof roleValue === 'string' ? roleValue : undefined;
  return { subject: org || claims.sub, actor:claims.sub, ceo:org ? ['ceo','org:ceo'].includes(role || '') : true };
}
export function verifyWebhook(raw: Buffer | undefined, signature: string | undefined): void {
  const secret = process.env.GYSM_WEBHOOK_SECRET;
  if (!secret || secret.length < 32) throw new ServiceUnavailableException('Webhook verification is not configured');
  if (!raw || !signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) throw new UnauthorizedException();
  const expected = createHmac('sha256', secret).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7),'hex'))) throw new UnauthorizedException();
}
