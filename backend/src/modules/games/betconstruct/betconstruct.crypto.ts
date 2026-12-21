/**
 * Pascal Games (BetConstruct RGS) — request signing / verification.
 *
 * Two independent signature schemes are used by this integration:
 *
 *  1) PublicKey  (every WALLET call: Authentication, GetBalance, Withdraw,
 *     Deposit, WithdrawAndDeposit, Rollback — and RoundHistory):
 *         PublicKey = SHA256( jsonBody + SharedKey )              [lowercase hex]
 *     where `jsonBody` is the request JSON object serialized with its
 *     properties ordered by name (ordinal / char-by-char, A–Z before a–z),
 *     WITHOUT the PublicKey property, with no extra spaces or line breaks,
 *     UTF-8, and — critically — with every number preserved EXACTLY as the
 *     peer sent it (`10.50` and `10.5` hash differently). See spec §Security.
 *
 *  2) RAuth  (the Get Games catalogue dump, server-to-server):
 *         ra-signature = SHA256( ra-user + ra-request-id + privateKey )
 *
 * Because numbers must be byte-exact, VERIFICATION cannot JSON.parse then
 * re-serialize (that would turn `12.7500` into `12.75`). Instead we rebuild
 * the canonical string from the RAW request bytes, re-ordering only the
 * top-level keys and copying each value's source text verbatim. This mirrors
 * the vendor's own C# verify sample (JsonNode preserves the raw number token).
 *
 * All wallet request bodies are flat objects, but the scanner below handles
 * nested objects/arrays correctly too, so it is safe for any body shape.
 *
 * The exported self-test checks both schemes against the documented golden
 * vectors and runs once at import in non-production so a regression is loud.
 */
import crypto from 'node:crypto';

export function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

/** One top-level member of a JSON object: its key and its verbatim source text. */
interface RawMember {
  key: string;
  /** The value's exact source substring (numbers/strings preserved byte-for-byte). */
  raw: string;
}

/**
 * Scan a JSON object string and return its top-level members with each value's
 * source text preserved exactly. Throws on malformed input.
 */
export function scanTopLevelMembers(input: string): RawMember[] {
  const s = input;
  const n = s.length;
  let i = 0;

  const isWs = (ch: string) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
  const skipWs = () => {
    while (i < n && isWs(s[i])) i++;
  };

  // Advance past a JSON string that starts at s[i] === '"'. Returns the decoded value.
  const readString = (): string => {
    if (s[i] !== '"') throw new Error('BC canon: expected string');
    const start = i;
    i++; // opening quote
    while (i < n) {
      const ch = s[i];
      if (ch === '\\') {
        i += 2; // escape + escaped char
        continue;
      }
      if (ch === '"') {
        i++; // closing quote
        return JSON.parse(s.slice(start, i)) as string;
      }
      i++;
    }
    throw new Error('BC canon: unterminated string');
  };

  // Advance past exactly one JSON value (any type), leaving i just after it.
  const skipValue = () => {
    skipWs();
    const ch = s[i];
    if (ch === '"') {
      readString();
      return;
    }
    if (ch === '{' || ch === '[') {
      const open = ch;
      const close = ch === '{' ? '}' : ']';
      let depth = 0;
      while (i < n) {
        const c = s[i];
        if (c === '"') {
          readString();
          continue;
        }
        if (c === open) depth++;
        else if (c === close) {
          depth--;
          i++;
          if (depth === 0) return;
          continue;
        }
        i++;
      }
      throw new Error('BC canon: unterminated container');
    }
    // number | true | false | null — read until a structural delimiter.
    const start = i;
    while (i < n && !isWs(s[i]) && s[i] !== ',' && s[i] !== '}' && s[i] !== ']') i++;
    if (i === start) throw new Error('BC canon: empty value');
  };

  skipWs();
  if (s[i] !== '{') throw new Error('BC canon: body is not a JSON object');
  i++; // opening brace
  skipWs();
  const members: RawMember[] = [];
  if (s[i] === '}') return members;

  for (;;) {
    skipWs();
    const key = readString();
    skipWs();
    if (s[i] !== ':') throw new Error('BC canon: expected ":"');
    i++;
    skipWs();
    const vStart = i;
    skipValue();
    const raw = s.slice(vStart, i).trim();
    members.push({ key, raw });
    skipWs();
    if (s[i] === ',') {
      i++;
      continue;
    }
    if (s[i] === '}') break;
    throw new Error('BC canon: expected "," or "}"');
  }
  return members;
}

export interface CanonResult {
  /** Canonical body string: keys sorted ordinal, PublicKey removed, values verbatim. */
  canonical: string;
  /** The PublicKey value carried in the body, or null if absent. */
  publicKey: string | null;
}

/**
 * Build the canonical string that must be hashed, from the RAW request body.
 * Excludes the PublicKey property and orders the remaining keys by name
 * (ordinal / UTF-16 code unit, which matches .NET's StringComparer.Ordinal
 * for ASCII PascalCase keys), preserving every value's source text.
 */
export function canonicalizeBody(rawBody: string): CanonResult {
  const members = scanTopLevelMembers(rawBody);
  let publicKey: string | null = null;
  const kept: RawMember[] = [];
  for (const m of members) {
    if (m.key === 'PublicKey') {
      try {
        publicKey = JSON.parse(m.raw) as string;
      } catch {
        publicKey = null;
      }
      continue;
    }
    kept.push(m);
  }
  kept.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const canonical = `{${kept.map((m) => `${JSON.stringify(m.key)}:${m.raw}`).join(',')}}`;
  return { canonical, publicKey };
}

/**
 * Verify a wallet request's PublicKey against the raw body + shared key.
 * Constant-time, case-insensitive hex comparison (per the vendor sample).
 */
export function verifyPublicKey(rawBody: string, sharedKey: string): boolean {
  let canon: CanonResult;
  try {
    canon = canonicalizeBody(rawBody);
  } catch {
    return false;
  }
  if (!canon.publicKey) return false;
  const expected = sha256Hex(canon.canonical + sharedKey);
  const got = canon.publicKey.toLowerCase();
  if (got.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

/**
 * Compute the PublicKey for an OUTBOUND body we build (operator → RGS, e.g.
 * RoundHistory). `body` is an ordinary object; numbers are serialized by
 * JSON.stringify, which is correct for values we originate.
 */
export function signPublicKey(body: Record<string, unknown>, sharedKey: string): string {
  const sorted = Object.keys(body)
    .filter((k) => k !== 'PublicKey')
    .sort();
  const canonical = `{${sorted.map((k) => `${JSON.stringify(k)}:${JSON.stringify(body[k])}`).join(',')}}`;
  return sha256Hex(canonical + sharedKey);
}

/** RAuth per-request signature: SHA256(ra-user + ra-request-id + privateKey). */
export function rauthSignature(raUser: string, raRequestId: string, privateKey: string): string {
  return sha256Hex(`${raUser}${raRequestId}${privateKey}`);
}

/**
 * Build the four RAuth headers for a Get Games request. `nowMs` is injectable
 * for testing; the request-id is Unix seconds (UTC) + 15 (validity window).
 */
export function rauthHeaders(
  raUser: string,
  privateKey: string,
  nowMs: number = Date.now()
): Record<string, string> {
  const raRequestId = String(Math.floor(nowMs / 1000) + 15);
  return {
    'ra-user': raUser,
    'ra-request-id': raRequestId,
    'ra-signature': rauthSignature(raUser, raRequestId, privateKey),
    Referer: `betco.ra:${raUser}`,
  };
}

/**
 * Self-test against the documented golden vectors. Throws on mismatch.
 * Covers: (a) PublicKey canonicalization incl. byte-exact number preservation,
 * (b) RAuth signature.
 */
export function selfTest(): void {
  // (a) PublicKey golden (spec §Security, Shared Key "SHARED_KEY").
  const body =
    '{"OperatorId":18750115,"PlayerId":5123401,"Token":"a6f2c41e9b7d4c08b5e3f17d2c9a8e60",' +
    '"PublicKey":"0a37a764cb219017205f3e29e35de3577ac4cc465eae34fc11d039f387d77c8f"}';
  if (!verifyPublicKey(body, 'SHARED_KEY')) {
    throw new Error('BetConstruct crypto self-test FAILED: PublicKey golden vector');
  }

  // (a2) Byte-exact numbers: a reordered body with trailing-zero decimals must
  // canonicalize to the exact source tokens (not a re-serialized form).
  const withZeros = '{"B":10.50,"A":2.5000,"PublicKey":"x"}';
  const canon = canonicalizeBody(withZeros).canonical;
  if (canon !== '{"A":2.5000,"B":10.50}') {
    throw new Error(`BetConstruct crypto self-test FAILED: number preservation (${canon})`);
  }

  // (b) RAuth golden (spec §RAuth signature example).
  const sig = rauthSignature('3f2b8c1e-7a4d-4e9b-9c21-5d6f0a8b2e47', '1761049800', 'your-private-key');
  if (sig !== 'c9545b7310c284c02ae2725055dc8bcc1dfe1b09d0102cd008ea92a3d31ef571') {
    throw new Error('BetConstruct crypto self-test FAILED: RAuth golden vector');
  }
}

// Fail loudly in non-production if the crypto ever regresses.
if (process.env.NODE_ENV !== 'production') {
  try {
    selfTest();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(err instanceof Error ? err.message : err);
  }
}
