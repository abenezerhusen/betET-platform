/**
 * One-off: mint a SoftQuo (Golden Race / Spinmatic) test player token for
 * SoftQuo's automated wallet-test tool.
 *
 * It creates (or refreshes) a DEDICATED test user — never an existing customer —
 * tops its ETB wallet to a known balance, and opens a fresh game session. It
 * prints the session token to paste into the wallet-test "Token" field, plus the
 * gameId and siteId the tool asks for.
 *
 * Run inside the backend runtime (uses the app's DATABASE_URL / RLS helpers):
 *
 *   npx tsx src/scripts/mint-softquo-token.ts
 *
 * Env (all optional):
 *   SOFTQUO_SITE_ID   Site ID                         (default 304663)
 *   SOFTQUO_GAME_ID   gameId to open                  (default 10100 Golden Race)
 *   TEST_PHONE        phone for the test user         (default 0900000782)
 *   TEST_BALANCE      ETB balance to ensure, >= 10    (default 100)
 */
import crypto from 'node:crypto';
import { withTenantClient } from '../infrastructure/db/tenant-client';

const SITE_ID = String(process.env.SOFTQUO_SITE_ID ?? '304663').trim();
const GAME_ID = String(process.env.SOFTQUO_GAME_ID ?? '10100').trim();
const TEST_PHONE = String(process.env.TEST_PHONE ?? '0900000782').trim();
const TEST_BALANCE = Math.max(10, Number(process.env.TEST_BALANCE ?? '100') || 100);

async function main(): Promise<void> {
  const result = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    // 1) Resolve the SoftQuo provider (and its tenant) by site id.
    const prov = await client.query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id
         FROM external_game_providers
        WHERE status = 'Active'
          AND config->>'kind' = 'softquo'
          AND config->>'site_id' = $1
        ORDER BY created_at ASC
        LIMIT 1`,
      [SITE_ID]
    );
    if (!prov.rows[0]) {
      throw new Error(
        `No Active SoftQuo provider found for site_id ${SITE_ID}. Run register-softquo-provider first.`
      );
    }
    const { id: providerId, tenant_id: tenantId } = prov.rows[0];

    // 2) Upsert a dedicated, clearly-labelled test user (role 'user', active).
    const user = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, phone, role, status, kyc_status, metadata)
       VALUES ($1, $2, 'user', 'active', 'verified', '{"note":"SoftQuo wallet test account"}'::jsonb)
       ON CONFLICT (tenant_id, phone) WHERE phone IS NOT NULL
       DO UPDATE SET status = 'active', updated_at = now()
       RETURNING id`,
      [tenantId, TEST_PHONE]
    );
    const userId = user.rows[0].id;

    // 3) Ensure an ETB wallet with at least TEST_BALANCE.
    const wallet = await client.query<{ balance: string }>(
      `INSERT INTO wallets (tenant_id, user_id, currency, balance, status)
       VALUES ($1, $2, 'ETB', $3::numeric, 'active')
       ON CONFLICT (tenant_id, user_id, currency)
       DO UPDATE SET balance = GREATEST(wallets.balance, $3::numeric),
                     status = 'active', updated_at = now()
       RETURNING balance::text`,
      [tenantId, userId, TEST_BALANCE]
    );
    const balance = Number(wallet.rows[0].balance);

    // 4) Open a fresh game session (24h). Its token == the sessionId SoftQuo
    //    gets back from /login and reuses for the rest of the flow.
    const token = crypto.randomBytes(24).toString('hex');
    await client.query(
      `INSERT INTO external_game_sessions
         (tenant_id, user_id, provider_id, game_id, session_token, launch_url, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, '', 'active', now() + interval '24 hours')`,
      [tenantId, userId, providerId, GAME_ID, token]
    );

    return { tenantId, userId, balance, token };
  });

  // eslint-disable-next-line no-console
  console.log('\n=== SoftQuo wallet test — player token ready ===');
  // eslint-disable-next-line no-console
  console.log(`Tenant:    ${result.tenantId}`);
  // eslint-disable-next-line no-console
  console.log(`Test user: ${result.userId}  (phone ${TEST_PHONE})`);
  // eslint-disable-next-line no-console
  console.log(`Balance:   ${result.balance} ETB`);
  // eslint-disable-next-line no-console
  console.log(`siteId:    ${SITE_ID}`);
  // eslint-disable-next-line no-console
  console.log(`gameId:    ${GAME_ID}`);
  // eslint-disable-next-line no-console
  console.log(`Wallet URL: https://api.1birr.bet/hooks/softquo`);
  // eslint-disable-next-line no-console
  console.log('\nPaste this into the wallet-test "Token" field:\n');
  // eslint-disable-next-line no-console
  console.log(`  ${result.token}\n`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('mint-softquo-token failed:', err);
    process.exit(1);
  });
