/**
 * Golden Race / Spinmatic (SoftQuo seamless wallet) — endpoint router.
 *
 * Mounted at `/hooks/softquo`. The Wallet URL we register with SoftQuo is
 * `{BACKEND_URL}/hooks/softquo`; SoftQuo appends the action to the path, so it
 * calls:
 *
 *   POST /hooks/softquo/login
 *   POST /hooks/softquo/balance
 *   POST /hooks/softquo/debit
 *   POST /hooks/softquo/credit
 *   POST /hooks/softquo/rollback
 *   POST /hooks/softquo/logout
 *
 * Security: calls are accepted only from whitelisted IPs AND must carry a valid
 * `fingerprint` = MD5(orderedValues + PrivateKey). Both are enforced here before
 * any business logic. Every reply is HTTP 200 with the SoftQuo envelope
 * ({status, code, message, data?}); an invalid signature is reported as an
 * error envelope, not an HTTP error, so SoftQuo can parse it.
 *
 * This router is completely independent of the BetConstruct wallet router.
 */
import { Router, type Request, type Response } from 'express';
import { withTenantClient } from '../../../infrastructure/db/tenant-client';
import { logger } from '../../../infrastructure/logger';
import {
  softquoEnforceIpAllowlist,
  isAllowedSoftquoIp,
  normalizeIp,
  openSoftquoSecrets,
} from './softquo.config';
import {
  REQUEST_FINGERPRINT_ORDER,
  SoftquoError,
  softquoError,
  type SoftquoMethod,
} from './softquo.protocol';
import { rawFingerprintValues, verifyRequestFingerprint } from './softquo.crypto';
import {
  login,
  balance,
  debit,
  credit,
  rollback,
  logout,
  resolveProviderBySiteId,
  SoftquoBalanceError,
  type SoftquoCtx,
  type SoftquoProviderRow,
} from './softquo.service';

const router = Router();

type Handler = (
  client: import('pg').PoolClient,
  provider: SoftquoProviderRow,
  ctx: SoftquoCtx
) => Promise<unknown>;

const HANDLERS: Record<SoftquoMethod, Handler> = {
  login,
  balance,
  debit,
  credit,
  rollback,
  logout,
};

function clientIp(req: Request): string {
  return normalizeIp(req.ip ?? req.socket.remoteAddress ?? '');
}

function rawBodyString(req: Request): string {
  const raw = (req as { rawBody?: Buffer }).rawBody;
  if (raw && raw.length > 0) return raw.toString('utf8');
  return JSON.stringify(req.body ?? {});
}

router.post('/:method', async (req: Request, res: Response) => {
  const method = String(req.params.method ?? '').toLowerCase() as SoftquoMethod;
  const handler = HANDLERS[method];
  if (!handler) {
    res.json(softquoError(SoftquoError.UNKNOWN_REQUEST, 'Unknown method'));
    return;
  }

  // 1) IP allowlist.
  const ip = clientIp(req);
  if (softquoEnforceIpAllowlist() && !isAllowedSoftquoIp(ip)) {
    logger.warn({ ip, method }, 'SoftQuo wallet call rejected: IP not whitelisted');
    res.status(403).json(softquoError(SoftquoError.INVALID_PLATFORM, 'IP not allowed'));
    return;
  }

  const rawBody = rawBodyString(req);
  const body = (req.body ?? {}) as Record<string, unknown>;

  // Byte-exact field accessor (preserves amount formatting for the fingerprint).
  let rawValues: Map<string, string>;
  try {
    rawValues = rawFingerprintValues(rawBody);
  } catch {
    res.json(softquoError(SoftquoError.MALFORMED_REQUEST));
    return;
  }

  const siteId = Number(body.siteId);
  if (!Number.isFinite(siteId)) {
    res.json(softquoError(SoftquoError.MALFORMED_REQUEST, 'Missing siteId'));
    return;
  }

  try {
    const result = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
      const provider = await resolveProviderBySiteId(client, siteId);
      if (!provider) {
        return softquoError(SoftquoError.INVALID_PLATFORM, 'Unknown site');
      }
      // 2) Fingerprint signature.
      const privateKey = openSoftquoSecrets(provider.encrypted_secret).private_key;
      if (!privateKey || !verifyRequestFingerprint(rawBody, REQUEST_FINGERPRINT_ORDER[method], privateKey)) {
        logger.warn({ ip, method, siteId }, 'SoftQuo wallet call rejected: invalid fingerprint');
        return softquoError(SoftquoError.INVALID_PLATFORM, 'Invalid fingerprint');
      }
      const ctx: SoftquoCtx = {
        body,
        ip,
        privateKey,
        raw: (key: string) => rawValues.get(key) ?? '',
      };
      return handler(client, provider, ctx);
    });
    res.json(result);
  } catch (err) {
    if (err instanceof SoftquoBalanceError) {
      res.json(softquoError(err.code));
      return;
    }
    logger.error({ err, method, siteId }, 'SoftQuo wallet handler error');
    res.json(softquoError(SoftquoError.GENERAL_ERROR));
  }
});

export default router;
