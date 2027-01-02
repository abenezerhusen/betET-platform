/**
 * SoftQuo login probe — proves OUR wallet endpoint accepts a correctly-signed
 * login using the REAL registered provider key, independent of SoftQuo's
 * launcher. Non-destructive: it does NOT overwrite the provider or its key; it
 * just mints a throwaway test session and calls /hooks/softquo/login.
 *
 * Run ON THE SERVER, in the backend dir:
 *   npx tsx src/scripts/softquo-login-probe.ts
 *
 * Interpreting the result:
 *   - {"status":true,...,"balance":"123.45",...}  -> OUR SIDE WORKS. The spinner
 *       is a SoftQuo-side issue (their stored Wallet URL must point at
 *       https://api.1birr.bet/hooks/softquo, or the launcher hash/whitelist).
 *   - {"status":false,"code":...}  -> our side rejected it; the code tells us why
 *       (102 invalid fingerprint/site, 106 token, etc.) and I fix it.
 *
 * Env: SOFTQUO_ENDPOINT (default http://localhost:4000), SOFTQUO_SITE_ID (304663),
 *      SOFTQUO_GAME_ID (10100).
 */
import crypto from 'node:crypto';
import { withTenantClient } from '../infrastructure/db/tenant-client';
import { openSoftquoSecrets } from '../modules/games/softquo/softquo.config';
import { computeFingerprint, rawFingerprintValues } from '../modules/games/softquo/softquo.crypto';
import { REQUEST_FINGERPRINT_ORDER } from '../modules/games/softquo/softquo.protocol';

const ENDPOINT = (process.env.SOFTQUO_ENDPOINT ?? 'http://localhost:4000').replace(/\/+$/, '');
const SITE_ID = String(process.env.SOFTQUO_SITE_ID ?? '304663');
const GAME_ID = String(process.env.SOFTQUO_GAME_ID ?? '10100');
const TEST_PHONE = '0900000783';

async function main(): Promise<void> {
  const prep = await withTenantClient({ tenantId: null, bypassRls: true }, async (c) => {
    const prov = await c.query<{ id: string; tenant_id: string; encrypted_secret: string | null }>(
      `SELECT id, tenant_id, encrypted_secret
         FROM external_game_providers
        WHERE config->>'kind'='softquo' AND config->>'site_id'=$1 AND status='Active'
        ORDER BY created_at ASC LIMIT 1`,
      [SITE_ID]
    );
    if (!prov.rows[0]) throw new Error(`No Active softquo provider for site ${SITE_ID}`);
    const p = prov.rows[0];
    const key = openSoftquoSecrets(p.encrypted_secret).private_key;
    if (!key) throw new Error('provider has no sealed private key');

    const u = await c.query<{ id: string }>(
      `INSERT INTO users (tenant_id, phone, role, status, kyc_status, metadata)
       VALUES ($1,$2,'user','active','verified','{"note":"softquo login probe"}'::jsonb)
       ON CONFLICT (tenant_id, phone) WHERE phone IS NOT NULL
       DO UPDATE SET status='active', updated_at=now()
       RETURNING id`,
      [p.tenant_id, TEST_PHONE]
    );
    const uid = u.rows[0].id;
    await c.query(
      `INSERT INTO wallets (tenant_id, user_id, currency, balance, status)
       VALUES ($1,$2,'ETB',123.45,'active')
       ON CONFLICT (tenant_id, user_id, currency)
       DO UPDATE SET balance=123.45, status='active', updated_at=now()`,
      [p.tenant_id, uid]
    );
    const token = crypto.randomBytes(24).toString('hex');
    await c.query(
      `INSERT INTO external_game_sessions
         (tenant_id, user_id, provider_id, game_id, session_token, launch_url, status, expires_at)
       VALUES ($1,$2,$3,$4,$5,'','active', now()+interval '1 hour')`,
      [p.tenant_id, uid, p.id, GAME_ID, token]
    );
    return { key, token };
  });

  const fields: Record<string, string> = {
    action: 'login',
    token: prep.token,
    gameId: GAME_ID,
    clientPlatform: 'desktop',
    clientIp: '127.0.0.1',
    timestamp: String(Math.floor(Date.now() / 1000)),
    requestId: `probe-${Date.now()}`,
    siteId: SITE_ID,
  };
  const vals = rawFingerprintValues(JSON.stringify(fields));
  const fp = computeFingerprint(
    REQUEST_FINGERPRINT_ORDER.login.map((k) => vals.get(k) ?? ''),
    prep.key
  );
  const body = JSON.stringify({ ...fields, fingerprint: fp });

  const res = await fetch(`${ENDPOINT}/hooks/softquo/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const text = await res.text();
  // eslint-disable-next-line no-console
  console.log(`\nPOST ${ENDPOINT}/hooks/softquo/login  ->  HTTP ${res.status}`);
  // eslint-disable-next-line no-console
  console.log(text);
  // eslint-disable-next-line no-console
  console.log(
    '\nIf status:true with a balance -> our side is correct; fix SoftQuo\'s stored Wallet URL / launcher.'
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('softquo-login-probe failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
