/**
 * Golden Race / Spinmatic (SoftQuo seamless wallet) — configuration + secrets.
 *
 * A SoftQuo provider is stored as an ordinary `external_game_providers` row so
 * its games surface in the user panel with no frontend change. What marks it as
 * SoftQuo and carries its (non-secret) settings is the `config` jsonb:
 *
 *   {
 *     "kind": "softquo",
 *     "site_id": 304663,                 // our SoftQuo Site ID
 *     "public_key": "YOF9MK851C074XJ",   // Remote API v3 key (non-secret)
 *     "launcher_url": "https://1birrbet-int-lobby.staging-hub.softquo.io/Launcher",
 *     "api_url": "https://1birrbet-int-api.staging-hub.softquo.io/api/v3",
 *     "group": "master"                  // default player group
 *   }
 *
 * The SIGNING SECRET (SoftQuo "Private Key", used for BOTH the wallet
 * fingerprint AND the launcher hash) lives sealed in `encrypted_secret`:
 *
 *   { "private_key": "..." }
 *
 * It is never echoed by the admin API (encrypted_secret is masked there).
 */
import { openSecret, sealSecret } from '../../../infrastructure/crypto/secret-cipher';

export const SOFTQUO_KIND = 'softquo';

/** SoftQuo gameId for each product family (put in the launcher `game` param). */
export const SOFTQUO_GAME_IDS = {
  SPINMATIC: '1000',
  GOLDEN_RACE: '10100',
} as const;

/**
 * Source IPs SoftQuo calls our wallet from. Staging is a single IP; override /
 * extend via SOFTQUO_IP_ALLOWLIST (comma separated) when SoftQuo gives the
 * production IP(s).
 */
export const SOFTQUO_IP_ALLOWLIST: string[] = (
  process.env.SOFTQUO_IP_ALLOWLIST ??
  [
    '18.193.250.160', // staging (SoftQuo-provided 2027-01-01)
  ].join(',')
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/**
 * Whether to enforce the IP allowlist. Enforced in production (and whenever
 * SOFTQUO_ENFORCE_IP=true); skipped in dev/test so local calls work.
 */
export function softquoEnforceIpAllowlist(): boolean {
  if (process.env.SOFTQUO_ENFORCE_IP === 'true') return true;
  if (process.env.SOFTQUO_ENFORCE_IP === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

/** Normalize an inbound IP (strip IPv4-mapped-IPv6 prefix) for comparison. */
export function normalizeIp(ip: string | undefined | null): string {
  if (!ip) return '';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

export function isAllowedSoftquoIp(ip: string | undefined | null): boolean {
  return SOFTQUO_IP_ALLOWLIST.includes(normalizeIp(ip));
}

export interface SoftquoProviderConfig {
  kind: string;
  site_id: number;
  public_key?: string;
  launcher_url: string;
  api_url?: string;
  group?: string;
}

export interface SoftquoSecrets {
  private_key: string;
}

export function isSoftquoConfig(config: unknown): config is SoftquoProviderConfig {
  return (
    !!config &&
    typeof config === 'object' &&
    (config as { kind?: unknown }).kind === SOFTQUO_KIND &&
    typeof (config as { site_id?: unknown }).site_id === 'number' &&
    typeof (config as { launcher_url?: unknown }).launcher_url === 'string'
  );
}

/** Default player group used when the config omits one. */
export function softquoGroup(config: SoftquoProviderConfig): string {
  return config.group && config.group.trim() ? config.group.trim() : 'master';
}

/** Open the sealed secret blob. Tolerant of a bare private-key string. */
export function openSoftquoSecrets(
  encryptedSecret: string | null | undefined
): SoftquoSecrets {
  const plain = openSecret(encryptedSecret);
  if (!plain) return { private_key: '' };
  try {
    const parsed = JSON.parse(plain) as Partial<SoftquoSecrets>;
    if (parsed && typeof parsed === 'object' && typeof parsed.private_key === 'string') {
      return { private_key: parsed.private_key };
    }
  } catch {
    // not JSON — treat as a bare private key
  }
  return { private_key: plain };
}

/** Seal the secret blob for storage in encrypted_secret. */
export function sealSoftquoSecrets(secrets: SoftquoSecrets): string {
  return sealSecret(JSON.stringify(secrets));
}
