/**
 * Pascal Games (BetConstruct RGS) — game launch URL builder.
 *
 * Unlike a generic provider, we do NOT call an upstream /launch endpoint:
 * the launch is simply an iFrame URL we build ourselves with a one-time
 * token. RGS then calls our /Authentication with that token (spec §Launch
 * game, §Front end).
 *
 *   Real mode:
 *   {RGS URL}/authorization.php?gameId=&token=&partnerId=&language=en
 *            &openType=real&devicetypeid=1
 */
import { BcDeviceType } from './betconstruct.protocol';
import { bcRgsUrl, type BcProviderConfig } from './betconstruct.config';

export interface BcLaunchParams {
  gameId: string;
  token: string;
  language?: string;
  deviceTypeId?: number;
  openType?: 'real' | 'fun';
  isMobile?: boolean;
  exitUrl?: string;
  depositUrl?: string;
  /** The GameModel.options string from the catalogue (e.g. "&k1=v1&k2=v2"). */
  options?: string | null;
}

export function buildBcLaunchUrl(config: BcProviderConfig, params: BcLaunchParams): string {
  const base = `${bcRgsUrl(config)}/authorization.php`;
  const qs = new URLSearchParams();
  qs.set('gameId', params.gameId);
  const openType = params.openType ?? 'real';
  if (openType === 'real') {
    qs.set('token', params.token);
  }
  qs.set('partnerId', String(config.partner_id));
  qs.set('language', params.language && params.language.length >= 2 ? params.language : 'en');
  qs.set('openType', openType);
  qs.set('devicetypeid', String(params.deviceTypeId ?? config.device_type ?? BcDeviceType.WEB));
  if (params.isMobile) qs.set('isMobile', 'true');
  if (params.exitUrl) qs.set('exitURL', params.exitUrl);
  if (params.depositUrl) qs.set('deposit_url', params.depositUrl);

  let url = `${base}?${qs.toString()}`;
  // GameModel.options is appended verbatim (already in &key=value form).
  if (params.options && params.options.trim().length > 0) {
    const extra = params.options.trim();
    url += extra.startsWith('&') ? extra : `&${extra}`;
  }
  return url;
}
