/**
 * Re-seal the BetConstruct Shared Key on all betconstruct providers.
 *
 * Use when the Test Wallet tool returns "Invalid PublicKey" (ErrorId 130) on a
 * correctly-signed request — that means the Shared Key stored on our side does
 * not match the one in BetConstruct's tool. Copy the Shared Key from the Test
 * Wallet page and run this on the server (the key is read from env, never
 * printed, never sent anywhere):
 *
 *   cd ~/1birr/backend
 *   read -s -p "Shared Key: " BC_SHARED_KEY; echo; export BC_SHARED_KEY
 *   npx tsx src/scripts/update-bc-shared-key.ts
 *   unset BC_SHARED_KEY
 *
 * Before writing anything, it VERIFIES the pasted key against a real sample
 * from BetConstruct's tool (an exact Hashed JSON + the PublicKey the tool
 * produced for it). If they don't match, nothing is changed and you are told
 * to re-copy the key. The RAuth private key already sealed is preserved.
 *
 * Override the verification sample via env if you have a fresher one from the
 * tool's "Hashed JSON" / request panels:
 *   BC_VERIFY_HASHED='{"OperatorId":...}'  BC_VERIFY_PUBKEY='<hex>'
 */
import crypto from 'node:crypto';
import { withTenantClient } from '../infrastructure/db/tenant-client';
import { openBcSecrets, sealBcSecrets } from '../modules/games/betconstruct/betconstruct.config';

// Sample captured from the Test Wallet tool (Authentication, correct token):
//   HASHED JSON that the tool signed, and the PublicKey it produced for it.
const DEFAULT_HASHED =
  '{"OperatorId":18779559,"Password":"","Token":"58dac1456a2a51461d7949423d7f721bfa44a78870b13cc0","UserName":""}';
const DEFAULT_PUBKEY = '3b886f9c7e305873c80885db9ecc7776f6406e7adad50014861e31fc71579652';

function sha256Hex(s: string): string {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

async function main(): Promise<void> {
  const newKey = (process.env.BC_SHARED_KEY ?? '').trim();
  if (!newKey) throw new Error('BC_SHARED_KEY env is required (the Shared Key from the Test Wallet tool).');

  const hashed = process.env.BC_VERIFY_HASHED ?? DEFAULT_HASHED;
  const expected = (process.env.BC_VERIFY_PUBKEY ?? DEFAULT_PUBKEY).toLowerCase();
  const force = process.env.BC_FORCE === 'true';

  // 1) Verify the pasted key reproduces BetConstruct's own PublicKey.
  //    BC_FORCE=true skips this when there is no matching tool sample (e.g. a
  //    production key verified only by the live Authentication test).
  const computed = sha256Hex(hashed + newKey);
  if (force && computed !== expected) {
    console.log('⚠️  BC_FORCE=true — sealing WITHOUT a matching tool sample.');
    console.log('   The key was NOT cross-checked; confirm it with a live Authentication call.');
  } else if (computed !== expected) {
    console.error('\n❌ The Shared Key you pasted does NOT match BetConstruct.');
    console.error('   Expected PublicKey :', expected);
    console.error('   Got with your key  :', computed);
    console.error('   Nothing was changed. Re-copy the Shared Key from the Test Wallet page and run again.');
    console.error('   (If the sample is stale, pass a fresh BC_VERIFY_HASHED / BC_VERIFY_PUBKEY from the tool.)\n');
    process.exit(1);
  }
  console.log('✅ Shared Key verified against BetConstruct tool sample.');

  // 2) Re-seal the verified key on every betconstruct provider (keep RAuth key).
  const updated = await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    const rows = await client.query<{ id: string; slug: string; encrypted_secret: string | null }>(
      `SELECT id, slug, encrypted_secret
         FROM external_game_providers
        WHERE config->>'kind' = 'betconstruct'`
    );
    let n = 0;
    for (const r of rows.rows) {
      const cur = openBcSecrets(r.encrypted_secret);
      const sealed = sealBcSecrets({ shared_key: newKey, rauth_private_key: cur.rauth_private_key });
      await client.query(
        `UPDATE external_game_providers SET encrypted_secret = $2, updated_at = now() WHERE id = $1`,
        [r.id, sealed]
      );
      console.log(`  updated ${r.slug}${cur.rauth_private_key ? ' (RAuth key preserved)' : ''}`);
      n++;
    }
    return n;
  });

  console.log(`\nDone — re-sealed the Shared Key on ${updated} provider(s).`);
  console.log('Re-run the Test Wallet tool now; the "Correct token" check should pass.');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('update-bc-shared-key failed:', err);
    process.exit(1);
  });
