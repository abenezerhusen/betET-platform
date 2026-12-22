/**
 * BetConstruct wallet self-test — runs the same checks as BetConstruct's
 * Test Wallet API tool against our live EndPoint, with correctly/incorrectly
 * signed requests, and asserts the exact ErrorIds the Casino API 3.1.4 guide
 * requires. Use it to prove the wallet is correct before (or independent of)
 * the official certification tool.
 *
 * It uses a DEDICATED test user (phone 0900000779 by default, separate from the
 * manual-tool user) and resets its balance to a known value each run, so it is
 * safe and repeatable. It signs with the REAL Shared Key read from the sealed
 * provider secret — nothing secret is printed.
 *
 * Run inside the backend runtime:
 *
 *   npx tsx src/scripts/bc-wallet-selftest.ts
 *
 * Env (optional):
 *   BC_ENDPOINT     base URL of the wallet host   (default https://api.1birr.bet)
 *   BC_PARTNER_ID   OperatorId / PartnerId         (default 18779559)
 *   TEST_PHONE      self-test user phone           (default 0900000779)
 *   START_BALANCE   starting ETB balance           (default 100)
 *
 * NOTE: the IP allowlist must permit the caller (set BETCONSTRUCT_ENFORCE_IP=false
 * during testing, or run from a whitelisted host). A "IP not allowed" response
 * means the allowlist is still blocking this machine.
 */
import crypto from 'node:crypto';
import { withTenantClient } from '../infrastructure/db/tenant-client';
import { openBcSecrets } from '../modules/games/betconstruct/betconstruct.config';
import { signPublicKey } from '../modules/games/betconstruct/betconstruct.crypto';

const ENDPOINT = (process.env.BC_ENDPOINT ?? 'https://api.1birr.bet').replace(/\/+$/, '');
const PARTNER_ID = Number(process.env.BC_PARTNER_ID ?? '18779559');
const TEST_PHONE = String(process.env.TEST_PHONE ?? '0900000779').trim();
const START_BALANCE = Number(process.env.START_BALANCE ?? '100') || 100;

type Json = Record<string, unknown>;

let sharedKey = '';
const results: { name: string; pass: boolean; detail: string }[] = [];

function check(name: string, pass: boolean, detail = ''): void {
  results.push({ name, pass, detail });
  // eslint-disable-next-line no-console
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : '  ->  ' + detail}`);
}

async function call(
  method: string,
  fields: Json,
  opts: { badSig?: boolean } = {}
): Promise<Json> {
  const key = opts.badSig ? sharedKey + 'WRONG' : sharedKey;
  const pk = signPublicKey(fields, key);
  const bodyStr = JSON.stringify({ ...fields, PublicKey: pk });
  const res = await fetch(`${ENDPOINT}/hooks/betconstruct/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyStr,
  });
  return (await res.json()) as Json;
}

const approx = (a: number, b: number) => Math.abs(a - b) < 0.00005;
const errId = (j: Json) => Number(j.ErrorId);
const ok = (j: Json) => j.HasError === false && Number(j.ErrorId) === 0;

async function main(): Promise<void> {
  // Resolve provider + shared key, and prepare the self-test player.
  const prep = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    const prov = await client.query<{
      id: string;
      tenant_id: string;
      encrypted_secret: string | null;
    }>(
      `SELECT id, tenant_id, encrypted_secret
         FROM external_game_providers
        WHERE status='Active' AND config->>'kind'='betconstruct'
          AND config->>'partner_id'=$1
        ORDER BY created_at ASC LIMIT 1`,
      [String(PARTNER_ID)]
    );
    if (!prov.rows[0]) throw new Error(`No Active bc provider for partner ${PARTNER_ID}`);
    const p = prov.rows[0];
    const sk = openBcSecrets(p.encrypted_secret).shared_key;
    if (!sk) throw new Error('Provider has no shared_key sealed');

    const game = await client.query<{ game_id: string }>(
      `SELECT game_id FROM external_game_provider_games
        WHERE provider_id=$1 AND enabled=true ORDER BY game_id ASC LIMIT 1`,
      [p.id]
    );
    if (!game.rows[0]) throw new Error('No enabled game to launch');

    const user = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, phone, role, status, kyc_status, metadata)
       VALUES ($1,$2,'user','active','verified','{"note":"BC wallet self-test"}'::jsonb)
       ON CONFLICT (tenant_id, phone) WHERE phone IS NOT NULL
       DO UPDATE SET status='active', updated_at=now()
       RETURNING id`,
      [p.tenant_id, TEST_PHONE]
    );
    const userId = user.rows[0].id;

    // Reset balance to a known starting value (self-test user only).
    await client.query(
      `INSERT INTO wallets (tenant_id, user_id, currency, balance, status)
       VALUES ($1,$2,'ETB',$3::numeric,'active')
       ON CONFLICT (tenant_id, user_id, currency)
       DO UPDATE SET balance=$3::numeric, status='active', updated_at=now()`,
      [p.tenant_id, userId, START_BALANCE]
    );

    const token = crypto.randomBytes(24).toString('hex');
    await client.query(
      `INSERT INTO external_game_sessions
         (tenant_id, user_id, provider_id, game_id, session_token, launch_url, status, expires_at)
       VALUES ($1,$2,$3,$4,$5,'','active', now() + interval '2 hours')`,
      [p.tenant_id, userId, p.id, game.rows[0].game_id, token]
    );
    return { token, gameId: Number(game.rows[0].game_id) };
  });

  sharedKey = (await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    const r = await client.query<{ encrypted_secret: string | null }>(
      `SELECT encrypted_secret FROM external_game_providers
        WHERE status='Active' AND config->>'kind'='betconstruct' AND config->>'partner_id'=$1
        ORDER BY created_at ASC LIMIT 1`,
      [String(PARTNER_ID)]
    );
    return openBcSecrets(r.rows[0]?.encrypted_secret).shared_key;
  })) as string;

  const { token, gameId } = prep;
  const base = Date.now(); // unique transaction-id base for this run
  const txn = (k: number) => base * 100 + k;

  // ---- Authentication ----
  const auth = await call('Authentication', { OperatorId: PARTNER_ID, Token: token });
  check('Authentication correct', ok(auth) && typeof auth.PlayerId !== 'undefined', JSON.stringify(auth));
  const playerId = Number(auth.PlayerId);
  let bal = Number(auth.TotalBalance);
  check('Authentication returns start balance', approx(bal, START_BALANCE), `bal=${bal}`);

  const auth2 = await call('Authentication', { OperatorId: PARTNER_ID, Token: token });
  check('Authentication is idempotent (same token still valid)', ok(auth2), JSON.stringify(auth2));

  check(
    'Authentication wrong PublicKey -> 130',
    errId(await call('Authentication', { OperatorId: PARTNER_ID, Token: token }, { badSig: true })) === 130
  );
  check(
    'Authentication wrong token -> 102',
    errId(await call('Authentication', { OperatorId: PARTNER_ID, Token: 'does-not-exist' })) === 102
  );

  // ---- GetBalance ----
  const gb = await call('GetBalance', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId });
  check('GetBalance correct matches auth balance', ok(gb) && approx(Number(gb.TotalBalance), bal), JSON.stringify(gb));
  check(
    'GetBalance wrong PlayerId -> 8',
    errId(await call('GetBalance', { OperatorId: PARTNER_ID, Token: token, PlayerId: -1 })) === 8
  );
  check(
    'GetBalance wrong token -> 102',
    errId(await call('GetBalance', { OperatorId: PARTNER_ID, Token: 'nope', PlayerId: playerId })) === 102
  );
  check(
    'GetBalance wrong PublicKey -> 130',
    errId(await call('GetBalance', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId }, { badSig: true })) === 130
  );

  // ---- Withdraw ----
  const wZero = await call('Withdraw', {
    OperatorId: PARTNER_ID, Token: token, PlayerId: playerId,
    WithdrawAmount: 0, RGSTransactionId: txn(1), GameId: gameId, TypeId: -1,
  });
  check('Withdraw zero amount -> success, balance unchanged', ok(wZero) && approx(Number(wZero.TotalBalance), bal), JSON.stringify(wZero));

  check(
    'Withdraw negative amount -> 109',
    errId(await call('Withdraw', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, WithdrawAmount: -1, RGSTransactionId: txn(2), GameId: gameId, TypeId: -1 })) === 109
  );
  check(
    'Withdraw insufficient balance -> 21',
    errId(await call('Withdraw', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, WithdrawAmount: 1000000000, RGSTransactionId: txn(3), GameId: gameId, TypeId: -1 })) === 21
  );

  const BET = txn(4);
  const wOk = await call('Withdraw', {
    OperatorId: PARTNER_ID, Token: token, PlayerId: playerId,
    WithdrawAmount: 2.0001, RGSTransactionId: BET, GameId: gameId, TypeId: -1,
  });
  bal -= 2.0001;
  check('Withdraw correct -> balance reduced by 2.0001', ok(wOk) && approx(Number(wOk.TotalBalance), bal), JSON.stringify(wOk));

  check(
    'Withdraw duplicate RGSTransactionId -> 110',
    errId(await call('Withdraw', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, WithdrawAmount: 2.0001, RGSTransactionId: BET, GameId: gameId, TypeId: -1 })) === 110
  );

  // ---- Deposit (win for the bet above) ----
  const WIN = txn(5);
  const dOk = await call('Deposit', {
    OperatorId: PARTNER_ID, Token: token, PlayerId: playerId,
    DepositAmount: 4.0001, RGSTransactionId: WIN, RGSRelatedTransactionId: BET, GameId: gameId, TypeId: 1,
  });
  bal += 4.0001;
  check('Deposit correct -> balance increased by 4.0001', ok(dOk) && approx(Number(dOk.TotalBalance), bal), JSON.stringify(dOk));

  check(
    'Deposit duplicate RGSTransactionId -> 111',
    errId(await call('Deposit', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, DepositAmount: 4.0001, RGSTransactionId: WIN, RGSRelatedTransactionId: BET, GameId: gameId, TypeId: 1 })) === 111
  );

  // ---- WithdrawAndDeposit ----
  const WD = txn(6);
  const wd = await call('WithdrawAndDeposit', {
    OperatorId: PARTNER_ID, Token: token, PlayerId: playerId,
    WithdrawAmount: 2.0, DepositAmount: 4.0, RGSTransactionId: WD, GameId: gameId, TypeId: 0,
  });
  bal += 2.0; // net +2
  check('WithdrawAndDeposit correct -> net +2', ok(wd) && approx(Number(wd.TotalBalance), bal), JSON.stringify(wd));
  check(
    'WithdrawAndDeposit duplicate RGSTransactionId -> 110',
    errId(await call('WithdrawAndDeposit', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, WithdrawAmount: 2.0, DepositAmount: 4.0, RGSTransactionId: WD, GameId: gameId, TypeId: 0 })) === 110
  );

  // ---- Rollback ----
  check(
    'Rollback wrong PlayerId -> 8',
    errId(await call('Rollback', { OperatorId: PARTNER_ID, Token: token, PlayerId: -1, RGSTransactionId: BET })) === 8
  );
  check(
    'Rollback unknown RGSTransactionId -> 107',
    errId(await call('Rollback', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, RGSTransactionId: txn(99) })) === 107
  );

  const rb = await call('Rollback', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, RGSTransactionId: BET });
  // Rollback reverses the bet (+2.0001) and its related win (-4.0001) => net -2.0000
  bal += 2.0001 - 4.0001;
  check('Rollback correct -> bet+win reversed', ok(rb) && approx(Number(rb.TotalBalance), bal), JSON.stringify(rb));

  const rb2 = await call('Rollback', { OperatorId: PARTNER_ID, Token: token, PlayerId: playerId, RGSTransactionId: BET });
  check('Rollback repeat -> idempotent, balance unchanged', ok(rb2) && approx(Number(rb2.TotalBalance), bal), JSON.stringify(rb2));

  // ---- Summary ----
  const passed = results.filter((r) => r.pass).length;
  // eslint-disable-next-line no-console
  console.log(`\n=== ${passed} / ${results.length} checks passed ===`);
  if (passed !== results.length) {
    // eslint-disable-next-line no-console
    console.log('FAILED:', results.filter((r) => !r.pass).map((r) => r.name).join('; '));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('bc-wallet-selftest failed:', err);
  process.exit(1);
});
