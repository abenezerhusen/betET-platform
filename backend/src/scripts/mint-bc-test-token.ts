/**
 * One-off: mint a BetConstruct test player token for the Test Wallet API tool
 * (rgsdoc-partnerapi.betconstruct.com/test-wallet).
 *
 * It creates (or refreshes) a DEDICATED test user — never an existing customer —
 * tops its ETB wallet to a known balance, and opens a fresh game session. It
 * prints the session_token to paste into the tool's "Token" field.
 *
 * Run inside the backend runtime (uses the app's DATABASE_URL / RLS helpers):
 *
 *   npx tsx src/scripts/mint-bc-test-token.ts
 *
 * Env (all optional):
 *   BC_PARTNER_ID   OperatorId / PartnerId         (default 18779559)
 *   TEST_PHONE      phone for the test user         (default 0900000777)
 *   TEST_BALANCE    ETB balance to ensure, >= 10    (default 100)
 *   BC_TENANT       tenant UUID (default: the tenant that owns the bc provider)
 */
import crypto from 'node:crypto';
import { withTenantClient } from '../infrastructure/db/tenant-client';

const PARTNER_ID = String(process.env.BC_PARTNER_ID ?? '18779559').trim();
const TEST_PHONE = String(process.env.TEST_PHONE ?? '0900000777').trim();
const TEST_BALANCE = Math.max(10, Number(process.env.TEST_BALANCE ?? '100') || 100);

async function main(): Promise<void> {
  const result = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    // 1) Resolve the BetConstruct provider (and its tenant) by partner id.
    const prov = await client.query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id
         FROM external_game_providers
        WHERE status = 'Active'
          AND config->>'kind' = 'betconstruct'
          AND config->>'partner_id' = $1
          ${process.env.BC_TENANT ? 'AND tenant_id = $2' : ''}
        ORDER BY created_at ASC
        LIMIT 1`,
      process.env.BC_TENANT ? [PARTNER_ID, process.env.BC_TENANT.trim()] : [PARTNER_ID]
    );
    if (!prov.rows[0]) {
      throw new Error(
        `No Active BetConstruct provider found for partner_id ${PARTNER_ID}. Run seed-betconstruct first.`
      );
    }
    const { id: providerId, tenant_id: tenantId } = prov.rows[0];

    // 2) Pick an enabled game to launch.
    const game = await client.query<{ game_id: string; name: string | null }>(
      `SELECT game_id, name
         FROM external_game_provider_games
        WHERE provider_id = $1 AND enabled = true
        ORDER BY game_id ASC
        LIMIT 1`,
      [providerId]
    );
    if (!game.rows[0]) {
      throw new Error(`Provider ${providerId} has no enabled games to launch.`);
    }
    const gameId = game.rows[0].game_id;

    // 3) Upsert a dedicated, clearly-labelled test user (role 'user', active).
    const user = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, phone, role, status, kyc_status, metadata)
       VALUES ($1, $2, 'user', 'active', 'verified', '{"note":"BetConstruct wallet test account"}'::jsonb)
       ON CONFLICT (tenant_id, phone) WHERE phone IS NOT NULL
       DO UPDATE SET status = 'active', updated_at = now()
       RETURNING id`,
      [tenantId, TEST_PHONE]
    );
    const userId = user.rows[0].id;

    // 4) Ensure an ETB wallet with at least TEST_BALANCE.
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

    // 5) Open a fresh game session (24h) — its token is what the tool uses.
    const token = crypto.randomBytes(24).toString('hex');
    await client.query(
      `INSERT INTO external_game_sessions
         (tenant_id, user_id, provider_id, game_id, session_token, launch_url, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, '', 'active', now() + interval '24 hours')`,
      [tenantId, userId, providerId, gameId, token]
    );

    return { tenantId, userId, gameId, balance, token, gameName: game.rows[0].name };
  });

  console.log('\n=== BetConstruct Test Wallet — player token ready ===');
  console.log(`Tenant:    ${result.tenantId}`);
  console.log(`Test user: ${result.userId}  (phone ${TEST_PHONE})`);
  console.log(`Balance:   ${result.balance} ETB`);
  console.log(`Game:      ${result.gameName ?? ''} (${result.gameId})`);
  console.log(`OperatorId / PartnerId: ${PARTNER_ID}`);
  console.log('\nPaste this into the Test Wallet tool "Token" field:\n');
  console.log(`  ${result.token}\n`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('mint-bc-test-token failed:', err);
    process.exit(1);
  });
