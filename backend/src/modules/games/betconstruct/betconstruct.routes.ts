/**
 * Pascal Games (BetConstruct RGS) — wallet endpoint router.
 *
 * Mounted at `/hooks/betconstruct`. The URL we register with BetConstruct is
 * `{BACKEND_URL}/hooks/betconstruct`; RGS appends the method name, so it calls:
 *
 *   POST /hooks/betconstruct/Authentication
 *   POST /hooks/betconstruct/GetBalance
 *   POST /hooks/betconstruct/Withdraw
 *   POST /hooks/betconstruct/Deposit
 *   POST /hooks/betconstruct/WithdrawAndDeposit
 *   POST /hooks/betconstruct/Rollback
 *
 * Security (spec §Security): calls are accepted only from whitelisted IPs and
 * must carry a valid PublicKey = SHA256(jsonBody + SharedKey). Both are
 * enforced here before any business logic runs. Every reply is HTTP 200 with
 * the HasError / ErrorId / ErrorDescription envelope (an invalid signature is
 * reported as ErrorId 130, matching the vendor sample).
 */
import { Router, type Request, type Response } from 'express';
import { withTenantClient } from '../../../infrastructure/db/tenant-client';
import { logger } from '../../../infrastructure/logger';
import { verifyPublicKey, scanTopLevelMembers } from './betconstruct.crypto';
import { BcError, bcError } from './betconstruct.protocol';
import {
  bcEnforceIpAllowlist,
  isAllowedBcIp,
  normalizeIp,
  openBcSecrets,
} from './betconstruct.config';
import {
  authenticate,
  getBalance,
  withdraw,
  deposit,
  withdrawAndDeposit,
  rollback,
  resolveProviderByOperatorId,
  BcBalanceError,
  type BcCtx,
  type BcProviderRow,
} from './betconstruct.service';

const router = Router();

type Handler = (
  client: import('pg').PoolClient,
  provider: BcProviderRow,
  ctx: BcCtx
) => Promise<Record<string, unknown>>;

const HANDLERS: Record<string, Handler> = {
  authentication: authenticate,
  getbalance: getBalance,
  withdraw,
  deposit,
  withdrawanddeposit: withdrawAndDeposit,
  rollback,
};

function clientIp(req: Request): string {
  // trust proxy is set to 1, so req.ip reflects the first forwarded hop.
  return normalizeIp(req.ip ?? req.socket.remoteAddress ?? '');
}

function rawBodyString(req: Request): string {
  const raw = (req as { rawBody?: Buffer }).rawBody;
  if (raw && raw.length > 0) return raw.toString('utf8');
  // Fallback (should not happen: app.ts captures rawBody for every request).
  return JSON.stringify(req.body ?? {});
}

router.post('/:method', async (req: Request, res: Response) => {
  const method = String(req.params.method ?? '').toLowerCase();
  const handler = HANDLERS[method];
  if (!handler) {
    res.status(404).json(bcError(BcError.GENERAL_ERROR, 'Unknown method'));
    return;
  }

  // 1) IP allowlist (spec §Security).
  const ip = clientIp(req);
  if (bcEnforceIpAllowlist() && !isAllowedBcIp(ip)) {
    logger.warn({ ip, method }, 'BetConstruct wallet call rejected: IP not whitelisted');
    res.status(403).json(bcError(BcError.GENERAL_ERROR, 'IP not allowed'));
    return;
  }

  const rawBody = rawBodyString(req);
  const body = (req.body ?? {}) as Record<string, unknown>;

  // Byte-exact token accessor for Int64 ids (avoids JS number precision loss).
  const tokenMap = new Map<string, string>();
  try {
    for (const m of scanTopLevelMembers(rawBody)) {
      if (m.raw === 'null') continue;
      tokenMap.set(m.key, m.raw);
    }
  } catch {
    /* fall back to parsed body only */
  }
  const ctx: BcCtx = {
    body,
    ip,
    rawToken: (key: string) => tokenMap.get(key) ?? null,
  };

  const operatorId = Number(body.OperatorId);
  if (!Number.isFinite(operatorId)) {
    res.json(bcError(BcError.GENERAL_ERROR, 'Missing OperatorId'));
    return;
  }

  try {
    const result = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
      const provider = await resolveProviderByOperatorId(client, operatorId);
      if (!provider) {
        return bcError(BcError.GENERAL_ERROR, 'Unknown operator');
      }
      // 2) PublicKey signature (spec §Security).
      const sharedKey = openBcSecrets(provider.encrypted_secret).shared_key;
      if (!sharedKey || !verifyPublicKey(rawBody, sharedKey)) {
        logger.warn({ ip, method, operatorId }, 'BetConstruct wallet call rejected: invalid PublicKey');
        return bcError(BcError.GENERAL_ERROR, 'Invalid PublicKey');
      }
      return handler(client, provider, ctx);
    });
    res.json(result);
  } catch (err) {
    if (err instanceof BcBalanceError) {
      // The transaction rolled back; report the specific wallet error.
      res.json(bcError(err.errorId));
      return;
    }
    logger.error({ err, method, operatorId }, 'BetConstruct wallet handler error');
    res.json(bcError(BcError.GENERAL_ERROR));
  }
});

export default router;
