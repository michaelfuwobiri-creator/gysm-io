import type { NextApiRequest, NextApiResponse } from 'next';
import { handleOpsRequest } from '../../../backend/ops/src/next-handler';

// Preserve the provider's exact raw bytes for Nest's HMAC verification.
// Nest/Express owns parsing, routing and response completion for this prefix.
export const config = { api: { bodyParser: false, externalResolver: true } };
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return handleOpsRequest(req, res);
}
