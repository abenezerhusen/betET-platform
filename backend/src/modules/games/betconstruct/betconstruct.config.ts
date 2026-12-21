/**
 * Pascal Games (BetConstruct RGS) — configuration + secret resolution.
 *
 * A BetConstruct provider is stored as an ordinary `external_game_providers`
 * row so its games auto-surface in the user panel with no frontend change.
 * What marks it as BetConstruct and carries its (non-secret) settings is the
 * `config` jsonb:
 *
 *   {
 *     "kind": "betconstruct",
 *     "partner_id": 18779559,          // OperatorId / PartnerId
 *     "rgs_url": "https://games.bcrgslaunchgame.com",  // launch host (base)
 *     "cms_url": "https://...",         // Get Games host (from PM; optional)
 *     "ra_user": "<uuid>",              // RAuth public id (not secret; from PM)
 *     "device_type": 1                  // default devicetypeid for launch
 *   }
 *
 * All SECRETS live sealed in `encrypted_secret` as a JSON blob so they are
 * never echoed by the admin API (which masks encrypted_secret):
 *
 *   { "shared_key": "...", "rauth_private_key": "..." }
 */
import { openSecret, sealSecret } from '../../../infrastructure/crypto/secret-cipher';

export const BC_KIND = 'betconstruct';

/** Base RGS launch host (we append /authorization.php). Stage == production. */
export const BC_DEFAULT_RGS_URL = (process.env.BETCONSTRUCT_RGS_URL ?? 'https://games.bcrgslaunchgame.com').replace(
  /\/+$/,
  ''
);

/** RGS Bonus / Creedroomz / RoundHistory host (optional, not used for wallet). */
export const BC_BONUS_URL = (
  process.env.BETCONSTRUCT_BONUS_URL ?? 'https://rgs-webadminpartnerapi.betconstruct.com'
).replace(/\/+$/, '');

/**
 * Source IPs BetConstruct calls our wallet from. Same list for stage and
 * production. Overridable via BETCONSTRUCT_IP_ALLOWLIST (comma separated).
 */
export const BC_IP_ALLOWLIST: string[] = (
  process.env.BETCONSTRUCT_IP_ALLOWLIST ??
  [
    '195.210.50.2', // transfer wallet
    '195.210.50.4',
    '195.210.50.5',
    '88.211.220.52',
    '195.210.50.7',
    '195.210.50.8',
    '195.210.50.9',
    '195.210.50.10',
    '195.210.50.11',
    '195.210.50.12',
    '195.210.50.13',
    '195.210.50.14',
    '195.210.50.15',
    '195.210.50.16',
    '195.210.50.17',
    '195.210.50.18',
  ].join(',')
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/**
 * Whether to enforce the IP allowlist. Enforced in production (and whenever
 * BETCONSTRUCT_ENFORCE_IP=true); skipped in dev/test so local calls work.
 */
export function bcEnforceIpAllowlist(): boolean {
  if (process.env.BETCONSTRUCT_ENFORCE_IP === 'true') return true;
  if (process.env.BETCONSTRUCT_ENFORCE_IP === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

/** Normalize an inbound IP (strip IPv4-mapped-IPv6 prefix) for comparison. */
export function normalizeIp(ip: string | undefined | null): string {
  if (!ip) return '';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

export function isAllowedBcIp(ip: string | undefined | null): boolean {
  return BC_IP_ALLOWLIST.includes(normalizeIp(ip));
}

export interface BcProviderConfig {
  kind: string;
  partner_id: number;
  rgs_url: string;
  cms_url?: string;
  ra_user?: string;
  device_type?: number;
}

export interface BcSecrets {
  shared_key: string;
  rauth_private_key?: string;
}

export function isBcConfig(config: unknown): config is BcProviderConfig {
  return (
    !!config &&
    typeof config === 'object' &&
    (config as { kind?: unknown }).kind === BC_KIND &&
    typeof (config as { partner_id?: unknown }).partner_id === 'number'
  );
}

/** Resolve the launch base URL for a provider (config overrides the default). */
export function bcRgsUrl(config: BcProviderConfig): string {
  return (config.rgs_url ?? BC_DEFAULT_RGS_URL).replace(/\/+$/, '');
}

/**
 * Open the sealed secret blob. Backwards-tolerant: if the stored value is a
 * bare shared key (not JSON), treat it as { shared_key }.
 */
export function openBcSecrets(encryptedSecret: string | null | undefined): BcSecrets {
  const plain = openSecret(encryptedSecret);
  if (!plain) return { shared_key: '' };
  try {
    const parsed = JSON.parse(plain) as Partial<BcSecrets>;
    if (parsed && typeof parsed === 'object' && typeof parsed.shared_key === 'string') {
      return {
        shared_key: parsed.shared_key,
        rauth_private_key:
          typeof parsed.rauth_private_key === 'string' ? parsed.rauth_private_key : undefined,
      };
    }
  } catch {
    // not JSON — fall through and treat as a bare shared key
  }
  return { shared_key: plain };
}

/** Seal the secret blob for storage in encrypted_secret. */
export function sealBcSecrets(secrets: BcSecrets): string {
  return sealSecret(JSON.stringify(secrets));
}
