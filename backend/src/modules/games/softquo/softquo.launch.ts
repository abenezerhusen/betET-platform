/**
 * Golden Race / Spinmatic (SoftQuo seamless wallet) — launcher URL builder.
 *
 * We build the SoftQuo Launcher URL ourselves with a one-time token; SoftQuo's
 * hosted lobby then calls our /login with that token. No upstream /launch call.
 *
 *   {launcher_url}?token=&game=&backurl=&mode=1&language=en&group=master
 *                 &clientPlatform=desktop&h=<md5 hash>
 *
 * HASH: h = MD5( token + game + backurl + mode + language + group +
 *                clientPlatform + [cashierurl] + privateKey )
 * over the VALUES ACTUALLY SENT, in that order; an omitted optional is left out
 * of the hash too. privateKey is appended last and never appears in the URL.
 */
import { launcherHash } from './softquo.crypto';
import { softquoGroup, type SoftquoProviderConfig } from './softquo.config';

export interface SoftquoLaunchParams {
  gameId: string;
  token: string;
  backUrl: string;
  /** 'real' (1) or 'fun' (0). Default real. */
  openType?: 'real' | 'fun';
  language?: string;
  group?: string;
  clientPlatform?: 'desktop' | 'mobile';
  cashierUrl?: string;
}

export function buildSoftquoLaunchUrl(
  config: SoftquoProviderConfig,
  privateKey: string,
  params: SoftquoLaunchParams
): string {
  const base = config.launcher_url.replace(/\/+$/, '');

  const token = params.token;
  const game = params.gameId;
  const backurl = params.backUrl;
  const mode = params.openType === 'fun' ? '0' : '1';
  const language =
    params.language && params.language.length >= 2 ? params.language : 'en';
  const group = params.group && params.group.trim() ? params.group.trim() : softquoGroup(config);
  const clientPlatform = params.clientPlatform ?? 'desktop';
  const cashierurl = params.cashierUrl;

  // Ordered (key, value) pairs that are actually sent — the hash concatenates
  // the values in this exact order, then the private key.
  const ordered: Array<[string, string]> = [
    ['token', token],
    ['game', game],
    ['backurl', backurl],
    ['mode', mode],
    ['language', language],
    ['group', group],
    ['clientPlatform', clientPlatform],
  ];
  if (cashierurl) ordered.push(['cashierurl', cashierurl]);

  const h = launcherHash(
    ordered.map(([, v]) => v),
    privateKey
  );

  const qs = new URLSearchParams();
  for (const [k, v] of ordered) qs.set(k, v);
  qs.set('h', h);
  return `${base}?${qs.toString()}`;
}
