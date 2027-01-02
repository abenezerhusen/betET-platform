/**
 * SoftQuo (Golden Race / Spinmatic) wallet CRYPTO self-test — no DB required.
 *
 * Exercises the riskiest part of the integration: the MD5 fingerprint signing /
 * verification and the launcher hash, including byte-exact 2-decimal amounts.
 * It simulates how SoftQuo builds a request fingerprint, then checks our verifier
 * accepts it and rejects a tampered body.
 *
 * Run:  npx tsx src/scripts/softquo-crypto-selftest.ts
 *
 * NOTE: the exact field ORDERS live in softquo.protocol.ts and still need to be
 * confirmed against SoftQuo's live automated wallet-test tool before go-live.
 * This script only proves the signing machinery is internally consistent.
 */
import crypto from 'node:crypto';
import {
  computeFingerprint,
  verifyRequestFingerprint,
  signResponseData,
  launcherHash,
  rawFingerprintValues,
} from '../modules/games/softquo/softquo.crypto';
import {
  REQUEST_FINGERPRINT_ORDER,
  RESPONSE_FINGERPRINT_ORDER,
} from '../modules/games/softquo/softquo.protocol';

const PK = 'TEST_PRIVATE_KEY_123';
const md5 = (s: string) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

let ok = 0;
let fail = 0;
const check = (name: string, cond: boolean) => {
  if (cond) ok++;
  else {
    fail++;
    // eslint-disable-next-line no-console
    console.log('  FAIL:', name);
  }
};

// 1) login fingerprint round-trip (as SoftQuo would build it).
{
  const fields: Record<string, string> = {
    action: 'login',
    token: 'abc123',
    gameId: '10100',
    clientPlatform: 'desktop',
    clientIp: '18.193.250.160',
    timestamp: '1767300000',
    requestId: 'req-1',
    siteId: '304663',
  };
  const order = REQUEST_FINGERPRINT_ORDER.login;
  const fp = computeFingerprint(
    order.map((k) => fields[k]),
    PK
  );
  const body = JSON.stringify({ ...fields, fingerprint: fp });
  check('login verify accepts valid fingerprint', verifyRequestFingerprint(body, order, PK));
  const bad = JSON.stringify({ ...fields, siteId: '999999', fingerprint: fp });
  check('login verify rejects tampered body', !verifyRequestFingerprint(bad, order, PK));
}

// 2) debit with a byte-exact 2dp amount (100.00 must not collapse to 100).
{
  const order = REQUEST_FINGERPRINT_ORDER.debit;
  const fpValues = [
    'debit', 'abc123', '10100', '5', 'master', 'ETB', 'gc-1', 'tx-1',
    '100.00', 'bet', '1767300001', 'req-2', '304663',
  ];
  const fp = computeFingerprint(fpValues, PK);
  // Body carries transactionAmount as a JSON NUMBER literally written 100.00.
  const body =
    '{"action":"debit","sessionId":"abc123","gameId":"10100","playerId":"5",' +
    '"group":"master","currency":"ETB","gameCycle":"gc-1","transactionId":"tx-1",' +
    '"transactionAmount":100.00,"transactionCategory":"bet","timestamp":"1767300001",' +
    '"requestId":"req-2","siteId":"304663","fingerprint":"' + fp + '"}';
  const vals = rawFingerprintValues(body);
  check('raw amount preserved as 100.00', vals.get('transactionAmount') === '100.00');
  check('debit verify accepts numeric 2dp amount', verifyRequestFingerprint(body, order, PK));
}

// 3) response signing is deterministic and matches a manual MD5.
{
  const data: Record<string, unknown> = {
    playerId: '5',
    currency: 'ETB',
    balance: '2490.86',
    sessionId: 'abc123',
    group: 'master',
    timestamp: '1767300002',
    requestId: 'req-3',
  };
  const sig = signResponseData(data, RESPONSE_FINGERPRINT_ORDER.balance, PK);
  const manual = md5('5' + 'ETB' + '2490.86' + 'abc123' + 'master' + '1767300002' + 'req-3' + PK);
  check('response fingerprint matches manual md5', sig === manual);
}

// 4) launcher hash.
{
  const h = launcherHash(['tok', '10100', 'https://x/games', '1', 'en', 'master', 'desktop'], PK);
  check('launcher hash matches manual md5', h === md5('tok10100https://x/games1enmasterdesktop' + PK));
}

// eslint-disable-next-line no-console
console.log(`\nsoftquo crypto self-test: ${ok} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
