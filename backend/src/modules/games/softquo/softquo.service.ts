/**
 * Golden Race / Spinmatic (SoftQuo seamless wallet) — business logic.
 *
 * Implements the SoftQuo → operator methods: login, balance, debit (bet),
 * credit (win), rollback, logout.
 *
 * Money moves on the player's ETB `wallets.balance` (the same column every
 * other provider uses, so the player keeps ONE balance) and is mirrored into
 * the main `transactions` table for reporting, with a `sq:` reference prefix so
 * it never collides with BetConstruct's `bc:` rows. Idempotency and rollback
 * lookup use the dedicated `softquo_transactions` table. Each method runs in one
 * withTenantClient() transaction (bypass RLS; tenant resolved from the session)
 * so a debit and its ledger row commit or roll back together.
 *
 * This module shares NO code or tables with the BetConstruct integration.
 */
import type { PoolClient } from 'pg';
import { emitToUser } from '../../../realtime/socket';
import { logger } from '../../../infrastructure/logger';
import {
  SoftquoError,
  softquoError,
  softquoOk,
  toAmount2dp,
  RESPONSE_FINGERPRINT_ORDER,
  type SoftquoErr,
  type SoftquoOk,
  type SoftquoMethod,
} from './softquo.protocol';
import { signResponseData } from './softquo.crypto';
import { isSoftquoConfig, softquoGroup, type SoftquoProviderConfig } from './softquo.config';

export interface SoftquoProviderRow {
  id: string;
  tenant_id: string;
  name: string;
  encrypted_secret: string | null;
  config: SoftquoProviderConfig;
}

/** Request context handed to each method. */
export interface SoftquoCtx {
  body: Record<string, unknown>;
  /** Byte-exact source value for a field (preserves amount formatting), or ''. */
  raw: (key: string) => string;
  ip: string | null;
  privateKey: string;
}

interface SessionRow {
  id: string;
  tenant_id: string;
  user_id: string;
  provider_id: string;
  game_id: string;
  status: string;
  expired: boolean;
}

/* --------------------------------------------------------------------- */
/* Provider + session + player helpers                                    */
/* --------------------------------------------------------------------- */

/** Resolve a SoftQuo provider by its Site ID (config.site_id). */
export async function resolveProviderBySiteId(
  client: PoolClient,
  siteId: number
): Promise<SoftquoProviderRow | null> {
  const q = await client.query<{
    id: string;
    tenant_id: string;
    name: string;
    encrypted_secret: string | null;
    config: SoftquoProviderConfig;
  }>(
    `SELECT id, tenant_id, name, encrypted_secret, config
       FROM external_game_providers
      WHERE status = 'Active'
        AND config->>'kind' = 'softquo'
        AND (config->>'site_id') = $1
      ORDER BY created_at ASC
      LIMIT 1`,
    [String(siteId)]
  );
  const row = q.rows[0];
  if (!row || !isSoftquoConfig(row.config)) return null;
  return row;
}

/** sessionId == the launch session_token (we reuse the launch token value). */
async function findSessionByToken(
  client: PoolClient,
  token: string
): Promise<SessionRow | null> {
  if (!token) return null;
  const q = await client.query<{
    id: string;
    tenant_id: string;
    user_id: string;
    provider_id: string;
    game_id: string;
    status: string;
    expired: boolean;
  }>(
    `SELECT id, tenant_id, user_id, provider_id, game_id, status,
            (expires_at IS NOT NULL AND expires_at < now()) AS expired
       FROM external_game_sessions
      WHERE session_token = $1
      LIMIT 1`,
    [token]
  );
  return q.rows[0] ?? null;
}

/** Get-or-create the stable integer playerId for a (tenant,user). */
async function getOrCreatePlayerId(
  client: PoolClient,
  tenantId: string,
  userId: string,
  currency = 'ETB'
): Promise<string> {
  const ins = await client.query<{ player_id: string }>(
    `INSERT INTO softquo_players (tenant_id, user_id, currency)
     VALUES ($1, $2, $3)
     ON CONFLICT (tenant_id, user_id) DO NOTHING
     RETURNING player_id::text`,
    [tenantId, userId, currency]
  );
  if (ins.rows[0]) return ins.rows[0].player_id;
  const sel = await client.query<{ player_id: string }>(
    `SELECT player_id::text FROM softquo_players WHERE tenant_id = $1 AND user_id = $2`,
    [tenantId, userId]
  );
  return sel.rows[0].player_id;
}

interface WalletRow {
  id: string;
  balance: string;
}

async function lockWallet(client: PoolClient, userId: string): Promise<WalletRow | null> {
  const q = await client.query<WalletRow>(
    `SELECT id, balance::text FROM wallets
      WHERE user_id = $1 AND currency = 'ETB' FOR UPDATE`,
    [userId]
  );
  return q.rows[0] ?? null;
}

async function readBalance(client: PoolClient, userId: string): Promise<number | null> {
  const q = await client.query<{ balance: string }>(
    `SELECT balance::text FROM wallets WHERE user_id = $1 AND currency = 'ETB' LIMIT 1`,
    [userId]
  );
  return q.rows[0] ? Number(q.rows[0].balance) : null;
}

async function getUserStatus(client: PoolClient, userId: string): Promise<string | null> {
  const q = await client.query<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [
    userId,
  ]);
  return q.rows[0]?.status ?? null;
}

/* --------------------------------------------------------------------- */
/* Field accessors + response signing                                     */
/* --------------------------------------------------------------------- */

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Response timestamp: Unix seconds (UTC). */
function nowTs(): string {
  return String(Math.floor(Date.now() / 1000));
}

/** Build a signed success envelope: fingerprint over the ordered data fields. */
function signed(method: SoftquoMethod, data: Record<string, unknown>, privateKey: string): SoftquoOk {
  const fingerprint = signResponseData(data, RESPONSE_FINGERPRINT_ORDER[method], privateKey);
  return softquoOk({ ...data, fingerprint });
}

/** Thrown to force a DB-transaction rollback while returning a SoftQuo error. */
export class SoftquoBalanceError extends Error {
  constructor(public readonly code: number) {
    super(`SoftQuo wallet error ${code}`);
  }
}

/* --------------------------------------------------------------------- */
/* Shared: resolve an authenticated player for a session call              */
/* --------------------------------------------------------------------- */

interface Resolved {
  session: SessionRow;
  playerId: string;
  group: string;
}

async function resolveSession(
  client: PoolClient,
  ctx: SoftquoCtx,
  opts: { allowExpired: boolean }
): Promise<Resolved | SoftquoErr> {
  const sessionId = str(ctx.body.sessionId);
  const session = await findSessionByToken(client, sessionId);
  if (!session) return softquoError(SoftquoError.INVALID_TOKEN);
  if (!opts.allowExpired && (session.status !== 'active' || session.expired)) {
    return softquoError(SoftquoError.INVALID_TOKEN);
  }
  const playerId = await getOrCreatePlayerId(client, session.tenant_id, session.user_id);
  const bodyPlayerId = str(ctx.body.playerId);
  if (!bodyPlayerId || bodyPlayerId !== playerId) {
    return softquoError(SoftquoError.WRONG_PLAYER_FOR_TOKEN);
  }
  const group = str(ctx.body.group) || 'master';
  return { session, playerId, group };
}

function isErr(v: Resolved | SoftquoErr): v is SoftquoErr {
  return (v as SoftquoErr).status === false;
}

/* --------------------------------------------------------------------- */
/* 1) login                                                              */
/* --------------------------------------------------------------------- */

export async function login(
  client: PoolClient,
  provider: SoftquoProviderRow,
  ctx: SoftquoCtx
): Promise<SoftquoOk | SoftquoErr> {
  const token = str(ctx.body.token);
  const session = await findSessionByToken(client, token);
  if (!session || session.status !== 'active' || session.expired) {
    return softquoError(SoftquoError.INVALID_TOKEN);
  }

  const status = await getUserStatus(client, session.user_id);
  if (!status) return softquoError(SoftquoError.INVALID_TOKEN);
  if (status !== 'active') return softquoError(SoftquoError.ACCOUNT_LOCKED);

  const playerId = await getOrCreatePlayerId(client, session.tenant_id, session.user_id);
  const balance = (await readBalance(client, session.user_id)) ?? 0;

  // Keep the launch token valid and reuse it as the sessionId. SoftQuo (and the
  // wallet-test tool) call later methods with this sessionId, so it must stay
  // stable — we only (re)activate the session and extend its expiry.
  await client.query(
    `UPDATE external_game_sessions
        SET status = 'active', expires_at = now() + interval '24 hours'
      WHERE id = $1`,
    [session.id]
  );

  return signed(
    'login',
    {
      playerId,
      currency: 'ETB',
      playerNickname: `p${playerId}`,
      balance: toAmount2dp(balance),
      sessionId: token,
      group: softquoGroup(provider.config),
      timestamp: nowTs(),
      requestId: str(ctx.body.requestId),
    },
    ctx.privateKey
  );
}

/* --------------------------------------------------------------------- */
/* 2) balance                                                            */
/* --------------------------------------------------------------------- */

export async function balance(
  client: PoolClient,
  _provider: SoftquoProviderRow,
  ctx: SoftquoCtx
): Promise<SoftquoOk | SoftquoErr> {
  const resolved = await resolveSession(client, ctx, { allowExpired: false });
  if (isErr(resolved)) return resolved;
  const { session, playerId, group } = resolved;

  const bal = (await readBalance(client, session.user_id)) ?? 0;
  return signed(
    'balance',
    {
      playerId,
      currency: 'ETB',
      balance: toAmount2dp(bal),
      sessionId: str(ctx.body.sessionId),
      group,
      timestamp: nowTs(),
      requestId: str(ctx.body.requestId),
    },
    ctx.privateKey
  );
}

/* --------------------------------------------------------------------- */
/* 3) debit (bet)                                                        */
/* --------------------------------------------------------------------- */

export async function debit(
  client: PoolClient,
  provider: SoftquoProviderRow,
  ctx: SoftquoCtx
): Promise<SoftquoOk | SoftquoErr> {
  const resolved = await resolveSession(client, ctx, { allowExpired: false });
  if (isErr(resolved)) return resolved;
  const { session, playerId, group } = resolved;

  const amount = num(ctx.raw('transactionAmount'));
  if (amount === null || amount < 0) return softquoError(SoftquoError.TRANSACTION_FAILED);
  const transactionId = str(ctx.body.transactionId);
  if (!transactionId) return softquoError(SoftquoError.MALFORMED_REQUEST);
  const gameCycle = str(ctx.body.gameCycle);
  const gameId = str(ctx.body.gameId);
  const category = str(ctx.body.transactionCategory);

  // Reserve idempotency atomically. A repeat transactionId → 116.
  const reserve = await client.query<{ platform_transaction_id: string }>(
    `INSERT INTO softquo_transactions
       (tenant_id, provider_id, user_id, player_id, kind, transaction_id,
        game_cycle, game_id, transaction_category, amount, currency, status, metadata)
     VALUES ($1,$2,$3,$4,'debit',$5,$6,$7,$8,$9::numeric,'ETB','completed','{}'::jsonb)
     ON CONFLICT (provider_id, transaction_id) WHERE kind <> 'rollback' DO NOTHING
     RETURNING platform_transaction_id`,
    [session.tenant_id, session.provider_id, session.user_id, playerId, transactionId, gameCycle, gameId, category, amount]
  );
  if (!reserve.rows[0]) return softquoError(SoftquoError.TRANSACTION_ALREADY_EXISTS);

  const wallet = await lockWallet(client, session.user_id);
  if (!wallet) return softquoError(SoftquoError.GENERAL_ERROR, 'Wallet not found');
  const before = Number(wallet.balance);
  if (before < amount) {
    // Abort so the reserved ledger row rolls back; SoftQuo may retry.
    throw new SoftquoBalanceError(SoftquoError.INSUFFICIENT_FUNDS);
  }
  const upd = await client.query<{ balance: string }>(
    `UPDATE wallets SET balance = balance - $2::numeric, version = version + 1,
            updated_at = now()
      WHERE id = $1 RETURNING balance::text`,
    [wallet.id, amount]
  );
  const after = Number(upd.rows[0].balance);

  await insertWalletTxn(client, {
    tenantId: session.tenant_id,
    walletId: wallet.id,
    userId: session.user_id,
    type: 'external_game_bet',
    amount: -amount,
    before,
    after,
    reference: `sq:d:${transactionId}`,
    provider,
    gameId,
  });

  return signed(
    'debit',
    {
      playerId,
      currency: 'ETB',
      balance: toAmount2dp(after),
      sessionId: str(ctx.body.sessionId),
      group,
      transactionId,
      timestamp: nowTs(),
      requestId: str(ctx.body.requestId),
    },
    ctx.privateKey
  );
}

/* --------------------------------------------------------------------- */
/* 4) credit (win)                                                       */
/* --------------------------------------------------------------------- */

export async function credit(
  client: PoolClient,
  provider: SoftquoProviderRow,
  ctx: SoftquoCtx
): Promise<SoftquoOk | SoftquoErr> {
  // Process even if the token has expired — only require that it exists.
  const resolved = await resolveSession(client, ctx, { allowExpired: true });
  if (isErr(resolved)) return resolved;
  const { session, playerId, group } = resolved;

  const amount = num(ctx.raw('transactionAmount'));
  if (amount === null || amount < 0) return softquoError(SoftquoError.TRANSACTION_FAILED);
  const transactionId = str(ctx.body.transactionId);
  if (!transactionId) return softquoError(SoftquoError.MALFORMED_REQUEST);
  const gameCycle = str(ctx.body.gameCycle);
  const gameId = str(ctx.body.gameId);
  const category = str(ctx.body.transactionCategory);

  const reserve = await client.query<{ platform_transaction_id: string }>(
    `INSERT INTO softquo_transactions
       (tenant_id, provider_id, user_id, player_id, kind, transaction_id,
        game_cycle, game_id, transaction_category, amount, currency, status, metadata)
     VALUES ($1,$2,$3,$4,'credit',$5,$6,$7,$8,$9::numeric,'ETB','completed','{}'::jsonb)
     ON CONFLICT (provider_id, transaction_id) WHERE kind <> 'rollback' DO NOTHING
     RETURNING platform_transaction_id`,
    [session.tenant_id, session.provider_id, session.user_id, playerId, transactionId, gameCycle, gameId, category, amount]
  );
  if (!reserve.rows[0]) return softquoError(SoftquoError.TRANSACTION_ALREADY_EXISTS);

  const wallet = await lockWallet(client, session.user_id);
  if (!wallet) return softquoError(SoftquoError.GENERAL_ERROR, 'Wallet not found');
  const before = Number(wallet.balance);
  const upd = await client.query<{ balance: string }>(
    `UPDATE wallets SET balance = balance + $2::numeric, version = version + 1,
            updated_at = now()
      WHERE id = $1 RETURNING balance::text`,
    [wallet.id, amount]
  );
  const after = Number(upd.rows[0].balance);

  if (amount > 0) {
    await insertWalletTxn(client, {
      tenantId: session.tenant_id,
      walletId: wallet.id,
      userId: session.user_id,
      type: 'external_game_win',
      amount,
      before,
      after,
      reference: `sq:c:${transactionId}`,
      provider,
      gameId,
    });
    emitToUser(session.tenant_id, session.user_id, 'notification', {
      type: 'game_win',
      title: 'You won!',
      message: `ETB ${amount.toFixed(2)} from ${provider.name}`,
      balance: after,
    });
  }

  return signed(
    'credit',
    {
      playerId,
      currency: 'ETB',
      balance: toAmount2dp(after),
      oldBalance: toAmount2dp(before),
      sessionId: str(ctx.body.sessionId),
      group,
      transactionId,
      timestamp: nowTs(),
      requestId: str(ctx.body.requestId),
    },
    ctx.privateKey
  );
}

/* --------------------------------------------------------------------- */
/* 5) rollback (cancel a debit by its transactionId)                      */
/* --------------------------------------------------------------------- */

export async function rollback(
  client: PoolClient,
  _provider: SoftquoProviderRow,
  ctx: SoftquoCtx
): Promise<SoftquoOk | SoftquoErr> {
  const resolved = await resolveSession(client, ctx, { allowExpired: true });
  if (isErr(resolved)) return resolved;
  const { session, playerId, group } = resolved;

  const transactionId = str(ctx.body.transactionId);
  if (!transactionId) return softquoError(SoftquoError.TRANSACTION_DOES_NOT_EXIST);

  // The original money transaction being cancelled (debit or credit).
  const orig = await client.query<{
    platform_transaction_id: string;
    user_id: string;
    tenant_id: string;
    provider_id: string;
    kind: string;
    status: string;
    amount: string;
  }>(
    `SELECT platform_transaction_id, user_id, tenant_id, provider_id, kind, status,
            amount::text
       FROM softquo_transactions
      WHERE provider_id = $1 AND transaction_id = $2 AND kind <> 'rollback'
      ORDER BY platform_transaction_id ASC
      LIMIT 1`,
    [session.provider_id, transactionId]
  );
  const row = orig.rows[0];
  if (!row) return softquoError(SoftquoError.TRANSACTION_DOES_NOT_EXIST);

  // Already rolled back → idempotent success with the current balance.
  if (row.status === 'rolled_back') {
    const bal = (await readBalance(client, row.user_id)) ?? 0;
    return signed(
      'rollback',
      {
        playerId,
        currency: 'ETB',
        balance: toAmount2dp(bal),
        sessionId: str(ctx.body.sessionId),
        group,
        transactionId,
        timestamp: nowTs(),
        requestId: str(ctx.body.requestId),
      },
      ctx.privateKey
    );
  }

  const wallet = await lockWallet(client, row.user_id);
  if (!wallet) return softquoError(SoftquoError.GENERAL_ERROR, 'Wallet not found');

  // A debit removed `amount` (stored positive) → refund +amount. A credit added
  // `amount` → reverse -amount.
  const origAmount = Number(row.amount);
  const delta = row.kind === 'debit' ? origAmount : -origAmount;

  const upd = await client.query<{ balance: string }>(
    `UPDATE wallets SET balance = balance + $2::numeric, version = version + 1,
            updated_at = now()
      WHERE id = $1 RETURNING balance::text`,
    [wallet.id, delta]
  );
  const after = Number(upd.rows[0].balance);

  await client.query(
    `UPDATE softquo_transactions SET status = 'rolled_back'
      WHERE platform_transaction_id = $1`,
    [row.platform_transaction_id]
  );
  // Mark the mirrored reporting transaction rolled back too.
  await client.query(
    `UPDATE transactions SET status = 'rolled_back'
      WHERE user_id = $1 AND reference IN ($2, $3) AND status = 'completed'`,
    [row.user_id, `sq:d:${transactionId}`, `sq:c:${transactionId}`]
  );
  // Record the rollback itself (excluded from the money idempotency index).
  await client.query(
    `INSERT INTO softquo_transactions
       (tenant_id, provider_id, user_id, player_id, kind, transaction_id,
        amount, currency, status, metadata)
     VALUES ($1,$2,$3,
             (SELECT player_id FROM softquo_players WHERE user_id = $3 LIMIT 1),
             'rollback',$4,$5::numeric,'ETB','completed','{}'::jsonb)`,
    [row.tenant_id, row.provider_id, row.user_id, transactionId, delta]
  );

  logger.info({ transactionId, userId: row.user_id, delta }, 'SoftQuo rollback applied');

  return signed(
    'rollback',
    {
      playerId,
      currency: 'ETB',
      balance: toAmount2dp(after),
      sessionId: str(ctx.body.sessionId),
      group,
      transactionId,
      timestamp: nowTs(),
      requestId: str(ctx.body.requestId),
    },
    ctx.privateKey
  );
}

/* --------------------------------------------------------------------- */
/* 6) logout                                                             */
/* --------------------------------------------------------------------- */

export async function logout(
  client: PoolClient,
  _provider: SoftquoProviderRow,
  ctx: SoftquoCtx
): Promise<SoftquoOk | SoftquoErr> {
  const sessionId = str(ctx.body.sessionId);
  const session = await findSessionByToken(client, sessionId);
  if (!session) return softquoError(SoftquoError.INVALID_TOKEN);

  const playerId = await getOrCreatePlayerId(client, session.tenant_id, session.user_id);
  await client.query(
    `UPDATE external_game_sessions SET status = 'ended', closed_at = now()
      WHERE id = $1 AND status = 'active'`,
    [session.id]
  );

  return signed(
    'logout',
    {
      playerId,
      sessionId,
      timestamp: nowTs(),
      requestId: str(ctx.body.requestId),
    },
    ctx.privateKey
  );
}

/* --------------------------------------------------------------------- */
/* Internal: mirror into the main transactions ledger (reporting parity)  */
/* --------------------------------------------------------------------- */

async function insertWalletTxn(
  client: PoolClient,
  p: {
    tenantId: string;
    walletId: string;
    userId: string;
    type: 'external_game_bet' | 'external_game_win';
    amount: number;
    before: number;
    after: number;
    reference: string;
    provider: SoftquoProviderRow;
    gameId: string | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO transactions
       (tenant_id, wallet_id, user_id, type, amount, before_balance,
        after_balance, currency, reference, status, metadata)
     VALUES ($1,$2,$3,$4,$5::numeric,$6::numeric,$7::numeric,'ETB',$8,'completed',$9::jsonb)
     ON CONFLICT DO NOTHING`,
    [
      p.tenantId,
      p.walletId,
      p.userId,
      p.type,
      p.amount,
      p.before,
      p.after,
      p.reference,
      JSON.stringify({
        provider: p.provider.name,
        provider_id: p.provider.id,
        kind: 'softquo',
        game_id: p.gameId,
      }),
    ]
  );
}
