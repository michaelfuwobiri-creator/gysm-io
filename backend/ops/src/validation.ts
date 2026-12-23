import { UnprocessableEntityException } from '@nestjs/common';
import type { Decision, Invoice } from '../../../lib/ops/types';
import { evaluateInvoice } from '../../../lib/ops/tax';
export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new UnprocessableEntityException('Invalid UUID');
  return value;
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export function invoiceDto(value: unknown): Invoice {
  if (!object(value)) throw new UnprocessableEntityException('Invalid invoice');
  if (!['packaging','logistics','entertainment','fines','services'].includes(value.category)) throw new UnprocessableEntityException('Invalid category');
  const keys = ['fixture_id','supplier','description','transcript','source','net_fils','trn','category','supplied_vat_fils'];
  if (Object.keys(value).some(k => !keys.includes(k)) || typeof value.fixture_id !== 'string' || value.fixture_id.length > 100 || typeof value.trn !== 'string' || value.trn.length > 50 || !['whatsapp','voice','pdf'].includes(value.source)) throw new UnprocessableEntityException('Invalid invoice');
  for (const key of ['supplier','description','transcript']) {
    if (!object(value[key]) || Object.keys(value[key]).some(k => !['en','ar'].includes(k)) || ['en','ar'].some(l => typeof value[key][l] !== 'string' || !value[key][l].trim() || value[key][l].length > 10000)) throw new UnprocessableEntityException('Invalid bilingual text');
  }
  try { evaluateInvoice(value as Invoice); } catch { throw new UnprocessableEntityException('Invalid tax input'); }
  return value as Invoice;
}
export function decisionDto(value: unknown): Decision {
  if (!object(value) || Object.keys(value).some(k => !['decision','reason'].includes(k)) || !['approved','rejected'].includes(value.decision) || (value.reason !== undefined && (typeof value.reason !== 'string' || value.reason.length > 500))) throw new UnprocessableEntityException('Invalid decision');
  return { decision:value.decision, ...(value.reason === undefined ? {} : { reason:value.reason.trim() }) };
}
