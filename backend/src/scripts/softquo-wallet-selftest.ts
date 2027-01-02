/**
 * SoftQuo (Golden Race / Spinmatic) wallet self-test — runs a full
 * login → balance → debit → credit → rollback flow against our LIVE local
 * wallet endpoint, with correctly / incorrectly signed requests, and asserts
 * the expected SoftQuo envelope + error codes and balance movements.
 *
 * It self-seeds a DEDICATED local test provider (siteId 304663, a throwaway
 * private key) and a DEDICATED test user, resetting the balance each run, so it
 * is safe and repeatable and does not depend on production credentials.
 *
 * Run inside the backend runtime:
 *   docker compose exec backend npx tsx src/scripts/softquo-wallet-selftest.ts
 *
 * Env (optional):
 *   SOFTQUO_ENDPOINT   wallet host base URL   (default http://localhost:4000)
 *   TEST_PHONE         self-test user phone   (default 0900000781)
 *   START_BALANCE      starting ETB balance   (default 100)
 *
 * NOTE: proves our signer and verifier agree and the business logic is correct.
 * The EXACT field orders must still be confirmed against SoftQuo's live wallet
 * test before go-live (they live in softquo.protocol.ts).
 */
import crypto from 'node:crypto';
import { withTenantClient } from '../infrastructure/db/tenant-client';
import {
  openSoftquoSecrets,
  sealSoftquoSecrets,
} from '../modules/games/softquo/softquo.config';
import {
  computeFingerprint,
  rawFingerprintValues,
} from '../modules/games/softquo/softquo.crypto';
import { REQUEST_FINGERPRINT_ORDER, type SoftquoMethod } from '../modules/games/softquo/softquo.protocol';

const ENDPOINT = (process.env.SOFTQUO_ENDPOINT ?? 'http://localhost:4000').replace(/\/+$/, '');
const TEST_PHONE = String(process.env.TEST_PHONE ?? '0900000781').trim();
const START_BALANCE = Number(process.env.START_BALANCE ?? '100') || 100;
const SITE_ID = 304663;
const GAME_ID = '10100';
const GROUP = 'master';
const TEST_PRIVATE_KEY = 'LOCAL_SOFTQUO_TEST_PRIVATE_KEY';

type Json = Record<string, unknown>;

let privateKey = '';
const results: { name: string; pass: boolean; detail: string }[] = [];
const check = (name: string, pass: boolean, detail = ''): void => {
  results.push({ name, pass, detail });
  // eslint-disable-next-line no-console
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : '  ->  ' + detail}`);
};

async function call(
  method: SoftquoMethod,
  fields: Json,
  opts: { badSig?: boolean } = {}
): Promise<Json> {
  const full = { action: method, siteId: String(SITE_ID), ...fields };
  // Compute the fingerprint from the EXACT JSON tokens so numeric amounts match
  // byte-for-byte what the server's scanner will read.
  const noFp = JSON.stringify(full);
  const vals = rawFingerprintValues(noFp);
  const order = REQUEST_FINGERPRINT_ORDER[method];
  const key = opts.badSig ? privateKey + 'WRONG' : privateKey;
  const fingerprint = computeFingerprint(order.map((k) => vals.get(k) ?? ''), key);
  const body = JSON.stringify({ ...full, fingerprint });
  const res = await fetch(`${ENDPOINT}/hooks/softquo/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  return (await res.json()) as Json;
}

const approx = (a: number, b: number) => Math.abs(a - b) < 0.005;
const code = (j: Json) => Number(j.code);
const ok = (j: Json) => j.status === true && Number(j.code) === 200;
const bal = (j: Json) => Number((j.data as Json | undefined)?.balance);

async function main(): Promise<void> {
  const prep = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    const tq = await client.query<{ id: string }>(
      `SELECT id FROM tenants ORDER BY (slug='default') DESC, created_at ASC LIMIT 1`
    );
    if (!tq.rows[0]) throw new Error('No tenant found');
    const tenantId = tq.rows[0].id;

    // Ensure a local SoftQuo test provider (siteId 304663) with a sealed key.
    const sealed = sealSoftquoSecrets({ private_key: TEST_PRIVATE_KEY });
    const config = {
      kind: 'softquo',
      site_id: SITE_ID,
      public_key: 'LOCALTESTPUBKEY',
      launcher_url: 'https://softquo.local/Launcher',
      api_url: 'https://softquo.local/api/v3',
      group: GROUP,
    };
    let prov = await client.query<{ id: string }>(
      `SELECT id FROM external_game_providers
        WHERE config->>'kind'='softquo' AND config->>'site_id'=$1 LIMIT 1`,
      [String(SITE_ID)]
    );
    let providerId: string;
    if (prov.rows[0]) {
      providerId = prov.rows[0].id;
      await client.query(
        `UPDATE external_game_providers
            SET status='Active', encrypted_secret=$2, config=$3::jsonb, updated_at=now()
          WHERE id=$1`,
        [providerId, sealed, JSON.stringify(config)]
      );
    } else {
      prov = await client.query<{ id: string }>(
        `INSERT INTO external_game_providers
           (tenant_id, name, slug, base_url, auth_method, encrypted_secret, sandbox, status, config)
         VALUES ($1,'Golden Race (SoftQuo test)','golden-race-softquo-test','https://softquo.local','none',$2,true,'Active',$3::jsonb)
         RETURNING id`,
        [tenantId, sealed, JSON.stringify(config)]
      );
      providerId = prov.rows[0].id;
    }

    // Enable the game for launch parity (not required by the wallet calls).
    await client.query(
      `INSERT INTO external_game_provider_games (provider_id, game_id, name, enabled)
       VALUES ($1,$2,'Golden Race',true)
       ON CONFLICT DO NOTHING`,
      [providerId, GAME_ID]
    );

    // Dedicated test user + wallet reset to a known balance.
    const user = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, phone, role, status, kyc_status, metadata)
       VALUES ($1,$2,'user','active','verified','{"note":"SoftQuo wallet self-test"}'::jsonb)
       ON CONFLICT (tenant_id, phone) WHERE phone IS NOT NULL
       DO UPDATE SET status='active', updated_at=now()
       RETURNING id`,
      [tenantId, TEST_PHONE]
    );
    const userId = user.rows[0].id;
    await client.query(
      `INSERT INTO wallets (tenant_id, user_id, currency, balance, status)
       VALUES ($1,$2,'ETB',$3::numeric,'active')
       ON CONFLICT (tenant_id, user_id, currency)
       DO UPDATE SET balance=$3::numeric, status='active', updated_at=now()`,
      [tenantId, userId, START_BALANCE]
    );

    const token = crypto.randomBytes(24).toString('hex');
    await client.query(
      `INSERT INTO external_game_sessions
         (tenant_id, user_id, provider_id, game_id, session_token, launch_url, status, expires_at)
       VALUES ($1,$2,$3,$4,$5,'','active', now() + interval '2 hours')`,
      [tenantId, userId, providerId, GAME_ID, token]
    );

    const pk = openSoftquoSecrets(sealed).private_key;
    return { token, privateKey: pk };
  });

  privateKey = prep.privateKey;
  const token = prep.token;
  const runBase = Date.now();
  const tx = (k: number) => `tx-${runBase}-${k}`;
  const rid = (k: number) => `req-${runBase}-${k}`;
  const ts = () => String(Math.floor(Date.now() / 1000));

  // ---- login ----
  const login1 = await call('login', { token, gameId: GAME_ID, clientPlatform: 'desktop', clientIp: '127.0.0.1', timestamp: ts(), requestId: rid(1) });
  check('login correct', ok(login1) && typeof (login1.data as Json)?.playerId !== 'undefined', JSON.stringify(login1));
  const playerId = String((login1.data as Json).playerId);
  let balance = bal(login1);
  check('login returns start balance', approx(balance, START_BALANCE), `bal=${balance}`);

  check('login repeat still valid (idempotent)', ok(await call('login', { token, gameId: GAME_ID, clientPlatform: 'desktop', clientIp: '127.0.0.1', timestamp: ts(), requestId: rid(2) })));
  check('login bad fingerprint -> 102', code(await call('login', { token, gameId: GAME_ID, clientPlatform: 'desktop', clientIp: '127.0.0.1', timestamp: ts(), requestId: rid(3) }, { badSig: true })) === 102);
  check('login unknown token -> 106', code(await call('login', { token: 'does-not-exist', gameId: GAME_ID, clientPlatform: 'desktop', clientIp: '127.0.0.1', timestamp: ts(), requestId: rid(4) })) === 106);

  // sessionId == the launch token (reused).
  const base = { sessionId: token, gameId: GAME_ID, playerId, group: GROUP, currency: 'ETB' };

  // ---- balance ----
  const b1 = await call('balance', { ...base, timestamp: ts(), requestId: rid(5) });
  check('balance correct matches login', ok(b1) && approx(bal(b1), balance), JSON.stringify(b1));
  check('balance wrong playerId -> 114', code(await call('balance', { ...base, playerId: '999999', timestamp: ts(), requestId: rid(6) })) === 114);
  check('balance wrong sessionId -> 106', code(await call('balance', { ...base, sessionId: 'nope', timestamp: ts(), requestId: rid(7) })) === 106);

  // ---- debit (bet) ----
  check('debit insufficient funds -> 107', code(await call('debit', { ...base, gameCycle: 'gc-big', transactionId: tx(10), transactionAmount: 1000000, transactionCategory: 'bet', timestamp: ts(), requestId: rid(8) })) === 107);

  const BET = tx(11);
  const d1 = await call('debit', { ...base, gameCycle: 'gc-1', transactionId: BET, transactionAmount: 2.05, transactionCategory: 'bet', timestamp: ts(), requestId: rid(9) });
  balance -= 2.05;
  check('debit correct -> balance reduced by 2.05', ok(d1) && approx(bal(d1), balance), JSON.stringify(d1));
  check('debit duplicate transactionId -> 116', code(await call('debit', { ...base, gameCycle: 'gc-1', transactionId: BET, transactionAmount: 2.05, transactionCategory: 'bet', timestamp: ts(), requestId: rid(10) })) === 116);

  // ---- credit (win) ----
  const WIN = tx(12);
  const c1 = await call('credit', { ...base, gameCycle: 'gc-1', transactionId: WIN, transactionAmount: 5.00, transactionCategory: 'win', gameCycleClosed: true, timestamp: ts(), requestId: rid(11) });
  balance += 5.0;
  check('credit correct -> balance increased by 5.00', ok(c1) && approx(bal(c1), balance), JSON.stringify(c1));
  check('credit duplicate transactionId -> 116', code(await call('credit', { ...base, gameCycle: 'gc-1', transactionId: WIN, transactionAmount: 5.00, transactionCategory: 'win', gameCycleClosed: true, timestamp: ts(), requestId: rid(12) })) === 116);

  // ---- rollback ----
  check('rollback unknown transactionId -> 117', code(await call('rollback', { ...base, gameCycle: 'gc-1', transactionId: tx(99), transactionAmount: 2.05, transactionCategory: 'bet', transactionType: 'debit', timestamp: ts(), requestId: rid(13) })) === 117);

  const r1 = await call('rollback', { ...base, gameCycle: 'gc-1', transactionId: BET, transactionAmount: 2.05, transactionCategory: 'bet', transactionType: 'debit', timestamp: ts(), requestId: rid(14) });
  balance += 2.05; // refund the bet
  check('rollback correct -> bet refunded', ok(r1) && approx(bal(r1), balance), JSON.stringify(r1));

  const r2 = await call('rollback', { ...base, gameCycle: 'gc-1', transactionId: BET, transactionAmount: 2.05, transactionCategory: 'bet', transactionType: 'debit', timestamp: ts(), requestId: rid(15) });
  check('rollback repeat -> idempotent, balance unchanged', ok(r2) && approx(bal(r2), balance), JSON.stringify(r2));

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
  console.error('softquo-wallet-selftest failed:', err);
  process.exit(1);
});
