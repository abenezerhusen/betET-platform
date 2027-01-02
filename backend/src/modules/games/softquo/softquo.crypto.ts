/**
 * Golden Race / Spinmatic (SoftQuo seamless wallet) — request signing.
 *
 * SoftQuo signs every wallet message with a `fingerprint`:
 *
 *     fingerprint = MD5( <field values concatenated in the documented order,
 *                         NO separators> + PrivateKey )                [lower hex]
 *
 * The same scheme signs OUR responses (over the response `data` field values in
 * their documented order) and the launcher URL hash.
 *
 * Because amounts must be byte-exact (`100.00` and `100` would hash
 * differently), VERIFICATION of an inbound request cannot JSON.parse then
 * re-serialize numbers. Instead we read each field's RAW source token from the
 * request body: string fields contribute their decoded text, while numbers and
 * booleans contribute their exact source token. For OUR responses we control
 * the formatting, so we build the values ourselves (already strings).
 *
 * This module is self-contained (no BetConstruct imports) so the two providers
 * stay fully independent.
 */
import crypto from 'node:crypto';

export function md5Hex(data: string): string {
  return crypto.createHash('md5').update(data, 'utf8').digest('hex');
}

/** One top-level JSON member: its key and the value's verbatim source text. */
interface RawMember {
  key: string;
  raw: string;
}

/**
 * Scan a flat JSON object string and return its top-level members with each
 * value's source text preserved exactly. Throws on malformed input. Handles
 * nested containers defensively although wallet bodies are flat.
 */
export function scanTopLevelMembers(input: string): RawMember[] {
  const s = input;
  const n = s.length;
  let i = 0;

  const isWs = (ch: string) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
  const skipWs = () => {
    while (i < n && isWs(s[i])) i++;
  };

  const readString = (): string => {
    if (s[i] !== '"') throw new Error('SQ canon: expected string');
    const start = i;
    i++;
    while (i < n) {
      const ch = s[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        return JSON.parse(s.slice(start, i)) as string;
      }
      i++;
    }
    throw new Error('SQ canon: unterminated string');
  };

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
      throw new Error('SQ canon: unterminated container');
    }
    const start = i;
    while (i < n && !isWs(s[i]) && s[i] !== ',' && s[i] !== '}' && s[i] !== ']') i++;
    if (i === start) throw new Error('SQ canon: empty value');
  };

  skipWs();
  if (s[i] !== '{') throw new Error('SQ canon: body is not a JSON object');
  i++;
  skipWs();
  const members: RawMember[] = [];
  if (s[i] === '}') return members;

  for (;;) {
    skipWs();
    const key = readString();
    skipWs();
    if (s[i] !== ':') throw new Error('SQ canon: expected ":"');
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
    throw new Error('SQ canon: expected "," or "}"');
  }
  return members;
}

/**
 * Build a map of field → fingerprint-value from a raw request body, preserving
 * byte-exact numbers. String fields yield their decoded text; numbers/booleans
 * yield their exact source token; null yields an empty string.
 */
export function rawFingerprintValues(rawBody: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of scanTopLevelMembers(rawBody)) {
    if (m.raw === 'null') {
      out.set(m.key, '');
      continue;
    }
    if (m.raw.startsWith('"')) {
      out.set(m.key, JSON.parse(m.raw) as string);
    } else {
      out.set(m.key, m.raw);
    }
  }
  return out;
}

/** fingerprint = MD5(values.join('') + privateKey). */
export function computeFingerprint(orderedValues: string[], privateKey: string): string {
  return md5Hex(orderedValues.join('') + privateKey);
}

/** Constant-time lower-hex comparison of two MD5 digests. */
export function fingerprintEquals(a: string, b: string): boolean {
  const x = (a ?? '').toLowerCase();
  const y = (b ?? '').toLowerCase();
  if (x.length !== y.length || x.length !== 32) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(x, 'hex'), Buffer.from(y, 'hex'));
  } catch {
    return false;
  }
}

/**
 * Verify an inbound request's fingerprint. `fieldOrder` is the documented list
 * of fields whose values are concatenated (the `fingerprint` field itself is
 * never part of that list). A missing field contributes an empty string.
 */
export function verifyRequestFingerprint(
  rawBody: string,
  fieldOrder: readonly string[],
  privateKey: string,
  fingerprintField = 'fingerprint'
): boolean {
  let values: Map<string, string>;
  try {
    values = rawFingerprintValues(rawBody);
  } catch {
    return false;
  }
  const provided = values.get(fingerprintField);
  if (!provided) return false;
  const ordered = fieldOrder.map((k) => values.get(k) ?? '');
  const expected = computeFingerprint(ordered, privateKey);
  return fingerprintEquals(provided, expected);
}

/**
 * Sign a response `data` object: concatenate the named fields' values (as
 * strings, in order) and MD5 with the private key. We originate these values so
 * they are already correctly formatted strings.
 */
export function signResponseData(
  data: Record<string, unknown>,
  fieldOrder: readonly string[],
  privateKey: string
): string {
  const ordered = fieldOrder.map((k) => {
    const v = data[k];
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    return String(v);
  });
  return computeFingerprint(ordered, privateKey);
}

/**
 * Launcher URL hash: MD5 of the VALUES actually sent (in the documented order)
 * + privateKey. Omit values for params that are not sent (defaults), matching
 * the order exactly.
 */
export function launcherHash(orderedValues: string[], privateKey: string): string {
  return computeFingerprint(orderedValues, privateKey);
}

/** Sanity self-test: MD5 primitive is correct (no SoftQuo golden vector here). */
export function selfTest(): void {
  const v = md5Hex('abc');
  if (v !== '900150983cd24fb0d6963f7d28e17f72') {
    throw new Error(`SoftQuo crypto self-test FAILED: MD5("abc") = ${v}`);
  }
  // Fingerprint assembly: values joined with no separators, key appended.
  const fp = computeFingerprint(['login', 'tok123', '10100'], 'SECRET');
  if (fp !== md5Hex('logintok12310100SECRET')) {
    throw new Error('SoftQuo crypto self-test FAILED: fingerprint assembly');
  }
}

if (process.env.NODE_ENV !== 'production') {
  try {
    selfTest();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(err instanceof Error ? err.message : err);
  }
}
