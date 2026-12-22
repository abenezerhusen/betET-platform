/**
 * Pascal Games (BetConstruct RGS) — wallet business logic.
 *
 * Implements the six RGS → operator methods exactly per spec:
 *   Authentication, GetBalance, Withdraw, Deposit, WithdrawAndDeposit, Rollback.
 *
 * Money moves on the player's ETB `wallets.balance` (same column the existing
 * external-games webhook uses, so behaviour matches Golden Race and the other
 * providers) and is mirrored into `transactions` for reporting. Idempotency and
 * the Int64 PlatformTransactionId come from `betconstruct_transactions`.
 *
 * Every method runs inside a single withTenantClient() transaction (bypass
 * RLS, tenant resolved from the session), so a debit and its ledger row commit
 * or roll back together.
 */
import type { PoolClient } from 'pg';
import { emitToUser } from '../../../realtime/socket';
import { logger } from '../../../infrastructure/logger';
import { BcError, bcError, bcOk, type BcErr } from './betconstruct.protocol';
import { isBcConfig, type BcProviderConfig } from './betconstruct.config';

export interface BcProviderRow {
  id: string;
  tenant_id: string;
  encrypted_secret: string | null;
  config: BcProviderConfig;
}

/** Request context handed to each method: parsed body + byte-exact id tokens. */
export interface BcCtx {
  body: Record<string, unknown>;
  /** Exact source token for a field (preserves Int64 precision), or null. */
  rawToken: (key: string) => string | null;
  ip: string | null;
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

/** Resolve a BetConstruct provider by its OperatorId (config.partner_id). */
export async function resolveProviderByOperatorId(
  client: PoolClient,
  operatorId: number
): Promise<BcProviderRow | null> {
  const q = await client.query<{
    id: string;
    tenant_id: string;
    encrypted_secret: string | null;
    config: BcProviderConfig;
  }>(
    `SELECT id, tenant_id, encrypted_secret, config
       FROM external_game_providers
      WHERE status = 'Active'
        AND config->>'kind' = 'betconstruct'
        AND (config->>'partner_id') = $1
      ORDER BY created_at ASC
      LIMIT 1`,
    [String(operatorId)]
  );
  const row = q.rows[0];
  if (!row || !isBcConfig(row.config)) return null;
  return row;
}

async function findSessionByToken(
  client: PoolClient,
  token: string
): Promise<SessionRow | null> {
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

/** Get-or-create the Int32 PlayerId for a (tenant,user). */
async function getOrCreatePlayerId(
  client: PoolClient,
  tenantId: string,
  userId: string,
  currency = 'ETB'
): Promise<number> {
  const ins = await client.query<{ player_id: number }>(
    `INSERT INTO betconstruct_players (tenant_id, user_id, currency)
     VALUES ($1, $2, $3)
     ON CONFLICT (tenant_id, user_id) DO NOTHING
     RETURNING player_id`,
    [tenantId, userId, currency]
  );
  if (ins.rows[0]) return ins.rows[0].player_id;
  const sel = await client.query<{ player_id: number }>(
    `SELECT player_id FROM betconstruct_players WHERE tenant_id = $1 AND user_id = $2`,
    [tenantId, userId]
  );
  return sel.rows[0].player_id;
}

async function getUserIdForPlayerId(
  client: PoolClient,
  playerId: number
): Promise<{ tenant_id: string; user_id: string } | null> {
  const q = await client.query<{ tenant_id: string; user_id: string }>(
    `SELECT tenant_id, user_id FROM betconstruct_players WHERE player_id = $1`,
    [playerId]
  );
  return q.rows[0] ?? null;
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

/** Player blocked when the account is not active. */
async function getUserStatus(client: PoolClient, userId: string): Promise<string | null> {
  const q = await client.query<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [
    userId,
  ]);
  return q.rows[0]?.status ?? null;
}

/* --------------------------------------------------------------------- */
/* Field accessors                                                        */
/* --------------------------------------------------------------------- */

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* --------------------------------------------------------------------- */
/* 1) Authentication                                                      */
/* --------------------------------------------------------------------- */

export async function authenticate(
  client: PoolClient,
  provider: BcProviderRow,
  ctx: BcCtx
): Promise<Record<string, unknown>> {
  const launchToken = String(ctx.body.Token ?? '');
  if (!launchToken) {
    // UserName/Password flow is only for downloadable clients; we launch in an
    // iFrame, so an empty token is an invalid token for us.
    return bcError(BcError.INVALID_TOKEN);
  }

  const session = await findSessionByToken(client, launchToken);
  if (!session || session.status !== 'active' || session.expired) {
    return bcError(BcError.INVALID_TOKEN);
  }

  const status = await getUserStatus(client, session.user_id);
  if (!status) return bcError(BcError.WRONG_PLAYER_ID);
  if (status !== 'active') return bcError(BcError.PLAYER_BLOCKED);

  const playerId = await getOrCreatePlayerId(client, session.tenant_id, session.user_id);
  const balance = (await readBalance(client, session.user_id)) ?? 0;

  // Keep the incoming token valid and return it unchanged. RGS (and the Test
  // Wallet tool) call Authentication repeatedly with the same token before
  // GetBalance/Withdraw/Deposit/Rollback, so the token must stay stable for the
  // lifetime of play — we must NOT rotate it here. We only (re)activate the
  // session and extend its expiry.
  await client.query(
    `UPDATE external_game_sessions
        SET status = 'active',
            expires_at = now() + interval '24 hours'
      WHERE id = $1`,
    [session.id]
  );

  return bcOk({
    OperatorId: provider.config.partner_id,
    Name: `Player ${playerId}`,
    NickName: `p${playerId}`,
    UserName: `p${playerId}`,
    Token: launchToken,
    TotalBalance: balance,
    Gender: true,
    Currency: 'ETB',
    Country: 'ET',
    PlayerId: playerId,
    UserIP: ctx.ip ?? '0.0.0.0',
  });
}

/* --------------------------------------------------------------------- */
/* 2) GetBalance                                                          */
/* --------------------------------------------------------------------- */

export async function getBalance(
  client: PoolClient,
  _provider: BcProviderRow,
  ctx: BcCtx
): Promise<Record<string, unknown>> {
  const token = String(ctx.body.Token ?? '');
  const playerId = num(ctx.body.PlayerId);
  const session = token ? await findSessionByToken(client, token) : null;
  if (!session || session.status !== 'active' || session.expired) {
    return bcError(BcError.INVALID_TOKEN);
  }
  const map = await getOrCreatePlayerId(client, session.tenant_id, session.user_id);
  if (playerId === null || playerId !== map) return bcError(BcError.WRONG_PLAYER_ID);

  const balance = (await readBalance(client, session.user_id)) ?? 0;
  return bcOk({ PlayerId: map, TotalBalance: balance, Token: token });
}

/* --------------------------------------------------------------------- */
/* Shared: resolve an authenticated player for a money call                */
/* --------------------------------------------------------------------- */

interface Resolved {
  session: SessionRow;
  playerId: number;
}

async function resolvePlayer(
  client: PoolClient,
  ctx: BcCtx,
  opts: { allowExpired: boolean }
): Promise<Resolved | BcErr> {
  const token = String(ctx.body.Token ?? '');
  const bodyPlayerId = num(ctx.body.PlayerId);
  const session = token ? await findSessionByToken(client, token) : null;
  if (!session) return bcError(BcError.INVALID_TOKEN);
  if (!opts.allowExpired && (session.status !== 'active' || session.expired)) {
    return bcError(BcError.INVALID_TOKEN);
  }
  const playerId = await getOrCreatePlayerId(client, session.tenant_id, session.user_id);
  if (bodyPlayerId === null || bodyPlayerId !== playerId) {
    return bcError(BcError.WRONG_PLAYER_ID);
  }
  return { session, playerId };
}

function isErr(v: Resolved | BcErr): v is BcErr {
  return (v as BcErr).HasError === true;
}

/* --------------------------------------------------------------------- */
/* 3) Withdraw (bet / debit)                                              */
/* --------------------------------------------------------------------- */

export async function withdraw(
  client: PoolClient,
  provider: BcProviderRow,
  ctx: BcCtx
): Promise<Record<string, unknown>> {
  const resolved = await resolvePlayer(client, ctx, { allowExpired: false });
  if (isErr(resolved)) return resolved;
  const { session, playerId } = resolved;

  // Bonus bets are not supported yet — reject so RGS never debits a bonus wallet.
  if (num(ctx.body.BonusDefId) !== null) return bcError(BcError.INVALID_BONUS_DEF_ID);

  const amount = num(ctx.body.WithdrawAmount);
  // Zero is a valid no-op (spec Withdraw "Zero amount" → no error, balance
  // unchanged). Only a missing or negative amount is a WRONG_TRANSACTION_AMOUNT.
  if (amount === null || amount < 0) return bcError(BcError.WRONG_TRANSACTION_AMOUNT);

  const rgsTxnId = ctx.rawToken('RGSTransactionId');
  if (!rgsTxnId) return bcError(BcError.WRONG_TRANSACTION_AMOUNT);
  const gameId = ctx.rawToken('GameId');
  const typeId = num(ctx.body.TypeId);

  // Reserve idempotency atomically. A repeat RGSTransactionId → 110.
  const reserve = await client.query<{ platform_transaction_id: string }>(
    `INSERT INTO betconstruct_transactions
       (tenant_id, provider_id, user_id, player_id, kind, rgs_transaction_id,
        game_id, type_id, amount, withdraw_amount, currency, status, metadata)
     VALUES ($1,$2,$3,$4,'withdraw',$5,$6,$7,$8::numeric,$8::numeric,'ETB','completed','{}'::jsonb)
     ON CONFLICT (provider_id, rgs_transaction_id) WHERE kind <> 'rollback' DO NOTHING
     RETURNING platform_transaction_id`,
    [session.tenant_id, session.provider_id, session.user_id, playerId, rgsTxnId, gameId, typeId, amount]
  );
  if (!reserve.rows[0]) return bcError(BcError.TRANSACTION_ALREADY_COMPLETE);
  const platformTxnId = reserve.rows[0].platform_transaction_id;

  const wallet = await lockWallet(client, session.user_id);
  if (!wallet) return bcError(BcError.GENERAL_ERROR, 'Wallet not found');
  const before = Number(wallet.balance);
  if (before < amount) {
    // Not enough balance: abort the whole transaction so the reserved ledger
    // row is rolled back and RGS may legitimately retry a different amount.
    throw new BcBalanceError(BcError.NOT_ENOUGH_BALANCE);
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
    reference: `bc:w:${rgsTxnId}`,
    provider,
    gameId,
    platformTxnId,
  });

  return bcOk({
    PlayerId: playerId,
    Token: String(ctx.body.Token ?? ''),
    TotalBalance: after,
    PlatformTransactionId: Number(platformTxnId),
  });
}

/* --------------------------------------------------------------------- */
/* 4) Deposit (win / credit)                                             */
/* --------------------------------------------------------------------- */

export async function deposit(
  client: PoolClient,
  provider: BcProviderRow,
  ctx: BcCtx
): Promise<Record<string, unknown>> {
  // Process even if the token has expired — only require that it exists.
  const resolved = await resolvePlayer(client, ctx, { allowExpired: true });
  if (isErr(resolved)) return resolved;
  const { session, playerId } = resolved;

  if (num(ctx.body.BonusDefId) !== null) return bcError(BcError.INVALID_BONUS_DEF_ID);

  const amount = num(ctx.body.DepositAmount);
  if (amount === null || amount < 0) return bcError(BcError.WRONG_TRANSACTION_AMOUNT);

  const rgsTxnId = ctx.rawToken('RGSTransactionId');
  if (!rgsTxnId) return bcError(BcError.WRONG_TRANSACTION_AMOUNT);
  const relatedId = ctx.rawToken('RGSRelatedTransactionId');
  const gameId = ctx.rawToken('GameId');
  const typeId = num(ctx.body.TypeId);

  const reserve = await client.query<{ platform_transaction_id: string }>(
    `INSERT INTO betconstruct_transactions
       (tenant_id, provider_id, user_id, player_id, kind, rgs_transaction_id,
        related_rgs_transaction_id, game_id, type_id, amount, deposit_amount,
        currency, status, metadata)
     VALUES ($1,$2,$3,$4,'deposit',$5,$6,$7,$8,$9::numeric,$9::numeric,'ETB','completed','{}'::jsonb)
     ON CONFLICT (provider_id, rgs_transaction_id) WHERE kind <> 'rollback' DO NOTHING
     RETURNING platform_transaction_id`,
    [
      session.tenant_id,
      session.provider_id,
      session.user_id,
      playerId,
      rgsTxnId,
      relatedId,
      gameId,
      typeId,
      amount,
    ]
  );
  if (!reserve.rows[0]) return bcError(BcError.DEPOSIT_ALREADY_RECEIVED);
  const platformTxnId = reserve.rows[0].platform_transaction_id;

  const wallet = await lockWallet(client, session.user_id);
  if (!wallet) return bcError(BcError.GENERAL_ERROR, 'Wallet not found');
  const before = Number(wallet.balance);
  const upd = await client.query<{ balance: string }>(
    `UPDATE wallets SET balance = balance + $2::numeric, version = version + 1,
            updated_at = now()
      WHERE id = $1 RETURNING balance::text`,
    [wallet.id, amount]
  );
  const after = Number(upd.rows[0].balance);

  await insertWalletTxn(client, {
    tenantId: session.tenant_id,
    walletId: wallet.id,
    userId: session.user_id,
    type: 'external_game_win',
    amount,
    before,
    after,
    reference: `bc:d:${rgsTxnId}`,
    provider,
    gameId,
    platformTxnId,
  });

  if (amount > 0) {
    emitToUser(session.tenant_id, session.user_id, 'notification', {
      type: 'game_win',
      title: 'You won!',
      message: `ETB ${amount.toFixed(2)} from ${'Pascal Games'}`,
      balance: after,
    });
  }

  return bcOk({
    PlayerId: playerId,
    Token: String(ctx.body.Token ?? ''),
    TotalBalance: after,
    PlatformTransactionId: Number(platformTxnId),
  });
}

/* --------------------------------------------------------------------- */
/* 5) WithdrawAndDeposit (bet + win in one call)                          */
/* --------------------------------------------------------------------- */

export async function withdrawAndDeposit(
  client: PoolClient,
  provider: BcProviderRow,
  ctx: BcCtx
): Promise<Record<string, unknown>> {
  const resolved = await resolvePlayer(client, ctx, { allowExpired: false });
  if (isErr(resolved)) return resolved;
  const { session, playerId } = resolved;

  if (num(ctx.body.BonusDefId) !== null) return bcError(BcError.INVALID_BONUS_DEF_ID);

  const wAmount = num(ctx.body.WithdrawAmount);
  const dAmount = num(ctx.body.DepositAmount);
  if (wAmount === null || wAmount < 0 || dAmount === null || dAmount < 0) {
    return bcError(BcError.WRONG_TRANSACTION_AMOUNT);
  }
  const rgsTxnId = ctx.rawToken('RGSTransactionId');
  if (!rgsTxnId) return bcError(BcError.WRONG_TRANSACTION_AMOUNT);
  const gameId = ctx.rawToken('GameId');
  const typeId = num(ctx.body.TypeId);

  const reserve = await client.query<{ platform_transaction_id: string }>(
    `INSERT INTO betconstruct_transactions
       (tenant_id, provider_id, user_id, player_id, kind, rgs_transaction_id,
        game_id, type_id, amount, withdraw_amount, deposit_amount, currency,
        status, metadata)
     VALUES ($1,$2,$3,$4,'withdraw_and_deposit',$5,$6,$7,$8::numeric,$9::numeric,$10::numeric,'ETB','completed','{}'::jsonb)
     ON CONFLICT (provider_id, rgs_transaction_id) WHERE kind <> 'rollback' DO NOTHING
     RETURNING platform_transaction_id`,
    [
      session.tenant_id,
      session.provider_id,
      session.user_id,
      playerId,
      rgsTxnId,
      gameId,
      typeId,
      dAmount - wAmount,
      wAmount,
      dAmount,
    ]
  );
  if (!reserve.rows[0]) return bcError(BcError.TRANSACTION_ALREADY_COMPLETE);
  const platformTxnId = reserve.rows[0].platform_transaction_id;

  const wallet = await lockWallet(client, session.user_id);
  if (!wallet) return bcError(BcError.GENERAL_ERROR, 'Wallet not found');
  const before = Number(wallet.balance);
  if (before < wAmount) throw new BcBalanceError(BcError.NOT_ENOUGH_BALANCE);

  const upd = await client.query<{ balance: string }>(
    `UPDATE wallets SET balance = balance - $2::numeric + $3::numeric,
            version = version + 1, updated_at = now()
      WHERE id = $1 RETURNING balance::text`,
    [wallet.id, wAmount, dAmount]
  );
  const after = Number(upd.rows[0].balance);

  if (wAmount > 0) {
    await insertWalletTxn(client, {
      tenantId: session.tenant_id,
      walletId: wallet.id,
      userId: session.user_id,
      type: 'external_game_bet',
      amount: -wAmount,
      before,
      after: before - wAmount,
      reference: `bc:w:${rgsTxnId}`,
      provider,
      gameId,
      platformTxnId,
    });
  }
  if (dAmount > 0) {
    await insertWalletTxn(client, {
      tenantId: session.tenant_id,
      walletId: wallet.id,
      userId: session.user_id,
      type: 'external_game_win',
      amount: dAmount,
      before: before - wAmount,
      after,
      reference: `bc:d:${rgsTxnId}`,
      provider,
      gameId,
      platformTxnId,
    });
  }

  return bcOk({
    PlayerId: playerId,
    Token: String(ctx.body.Token ?? ''),
    TotalBalance: after,
    PlatformTransactionId: Number(platformTxnId),
  });
}

/* --------------------------------------------------------------------- */
/* 6) Rollback (refund a bet, and its win if already paid)                */
/* --------------------------------------------------------------------- */

export async function rollback(
  client: PoolClient,
  _provider: BcProviderRow,
  ctx: BcCtx
): Promise<Record<string, unknown>> {
  // Process even if the token has expired — only require that it exists.
  const token = String(ctx.body.Token ?? '');
  const session = token ? await findSessionByToken(client, token) : null;
  if (!session) return bcError(BcError.INVALID_TOKEN);

  // Validate PlayerId against the token's player (spec Rollback "Wrong PlayerId"
  // → ErrorId 8), consistent with the other money methods.
  const bodyPlayerId = num(ctx.body.PlayerId);
  const mapPlayerId = await getOrCreatePlayerId(client, session.tenant_id, session.user_id);
  if (bodyPlayerId === null || bodyPlayerId !== mapPlayerId) {
    return bcError(BcError.WRONG_PLAYER_ID);
  }

  const rgsTxnId = ctx.rawToken('RGSTransactionId');
  if (!rgsTxnId) return bcError(BcError.TRANSACTION_NOT_FOUND);

  // The original bet (Withdraw or WithdrawAndDeposit) being rolled back.
  const orig = await client.query<{
    platform_transaction_id: string;
    user_id: string;
    tenant_id: string;
    provider_id: string;
    kind: string;
    status: string;
    withdraw_amount: string | null;
    deposit_amount: string | null;
  }>(
    `SELECT platform_transaction_id, user_id, tenant_id, provider_id, kind, status,
            withdraw_amount::text, deposit_amount::text
       FROM betconstruct_transactions
      WHERE provider_id = $1 AND rgs_transaction_id = $2 AND kind <> 'rollback'
      ORDER BY platform_transaction_id ASC
      LIMIT 1`,
    [session.provider_id, rgsTxnId]
  );
  const row = orig.rows[0];
  if (!row) return bcError(BcError.TRANSACTION_NOT_FOUND);

  // Already rolled back → idempotent success with the current balance.
  if (row.status === 'rolled_back') {
    const bal = (await readBalance(client, row.user_id)) ?? 0;
    return bcOk({ TotalBalance: bal, Token: token });
  }

  const wallet = await lockWallet(client, row.user_id);
  if (!wallet) return bcError(BcError.GENERAL_ERROR, 'Wallet not found');

  const withdrawAmt = Number(row.withdraw_amount ?? '0');
  const depositLeg = Number(row.deposit_amount ?? '0'); // WD win leg (if any)

  // Credit back the stake; reverse the WD win leg if there was one.
  let delta = withdrawAmt - depositLeg;

  // Also reverse any separate Deposit (win) that referenced this bet and is
  // still completed (spec: "if the bet already won, roll back the win too").
  const relatedWins = await client.query<{ platform_transaction_id: string; deposit_amount: string | null }>(
    `SELECT platform_transaction_id, deposit_amount::text
       FROM betconstruct_transactions
      WHERE provider_id = $1 AND related_rgs_transaction_id = $2
        AND kind = 'deposit' AND status = 'completed'`,
    [session.provider_id, rgsTxnId]
  );
  let relatedWinTotal = 0;
  for (const w of relatedWins.rows) relatedWinTotal += Number(w.deposit_amount ?? '0');
  delta -= relatedWinTotal;

  const upd = await client.query<{ balance: string }>(
    `UPDATE wallets SET balance = balance + $2::numeric, version = version + 1,
            updated_at = now()
      WHERE id = $1 RETURNING balance::text`,
    [wallet.id, delta]
  );
  const after = Number(upd.rows[0].balance);

  // Mark the original and any reversed wins as rolled back.
  await client.query(
    `UPDATE betconstruct_transactions SET status = 'rolled_back'
      WHERE platform_transaction_id = $1`,
    [row.platform_transaction_id]
  );
  if (relatedWins.rows.length > 0) {
    await client.query(
      `UPDATE betconstruct_transactions SET status = 'rolled_back'
        WHERE provider_id = $1 AND related_rgs_transaction_id = $2 AND kind = 'deposit'`,
      [session.provider_id, rgsTxnId]
    );
  }
  // Mark the mirrored reporting transactions as rolled back too.
  await client.query(
    `UPDATE transactions SET status = 'rolled_back'
      WHERE user_id = $1 AND reference IN ($2, $3) AND status = 'completed'`,
    [row.user_id, `bc:w:${rgsTxnId}`, `bc:d:${rgsTxnId}`]
  );

  // Record the rollback itself (excluded from the money idempotency index).
  await client.query(
    `INSERT INTO betconstruct_transactions
       (tenant_id, provider_id, user_id, player_id, kind, rgs_transaction_id,
        related_rgs_transaction_id, amount, currency, status, metadata)
     VALUES ($1,$2,$3,
             (SELECT player_id FROM betconstruct_players WHERE user_id = $3 LIMIT 1),
             'rollback',$4,$4,$5::numeric,'ETB','completed','{}'::jsonb)`,
    [row.tenant_id, row.provider_id, row.user_id, rgsTxnId, delta]
  );

  logger.info(
    { rgsTxnId, userId: row.user_id, delta, relatedWinTotal },
    'BetConstruct rollback applied'
  );

  return bcOk({ TotalBalance: after, Token: token });
}

/* --------------------------------------------------------------------- */
/* Internal helpers                                                       */
/* --------------------------------------------------------------------- */

/** Thrown to force a transaction rollback while returning a specific BC error. */
export class BcBalanceError extends Error {
  constructor(public readonly errorId: number) {
    super(`BetConstruct balance error ${errorId}`);
  }
}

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
    provider: BcProviderRow;
    gameId: string | null;
    platformTxnId: string;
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
        provider: 'Pascal Games',
        provider_id: p.provider.id,
        provider_slug: 'pascal-games',
        kind: 'betconstruct',
        game_id: p.gameId,
        platform_transaction_id: p.platformTxnId,
      }),
    ]
  );
}
