/**
 * Section 19 — public read-only endpoints for the General Config block.
 *
 *   GET /api/public/general          → user-safe subset of general.config
 *                                       (platform name, currency, country,
 *                                        social links, contact info,
 *                                        disclaimers, about, language
 *                                        toggle).
 *   GET /api/public/top-bets         → flat array (general.top_bets).
 *   GET /api/public/top-matches      → flat array (general.top_matches).
 *   GET /api/public/promotions       → flat array (general.promotions).
 *   GET /api/public/operation-hours  → operation hours window so the
 *                                       user-panel can disable the
 *                                       "Place Bet" button outside hours.
 *
 * These endpoints DO NOT require an authenticated session — only the
 * tenant header (which the user panel attaches on every request). They
 * never expose admin-only fields (cashier_*, sms_max_win_limit, etc.).
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import { withTenantClient } from '../../infrastructure/db/tenant-client';
import { BadRequestError } from '../../http/errors/http-error';
import {
  isWithinOperationHours,
  loadGeneralConfig,
} from '../admin/settings/general-config';
import {
  isMaintenanceActive,
  loadMaintenanceConfig,
} from '../admin/settings/maintenance-config';
import { loadAnnouncementConfig } from '../admin/settings/announcement-config';
import { loadFirstDepositConfig } from '../promotions/first-deposit';
import {
  deriveAuthConfig,
  loadNotificationSettings,
} from '../notifications/notification-config';
import * as swagger from '../../swagger/registry';

const router = Router();

function requireTenantId(req: Request): string {
  const tenantId = req.tenant?.id ?? req.user?.tenantId ?? null;
  if (!tenantId) throw new BadRequestError('Tenant context required');
  return tenantId;
}

swagger.registerPath({
  method: 'get',
  path: '/api/public/general',
  summary: 'Public-safe general configuration (Section 19)',
  tags: ['Public'],
  responses: { '200': { description: 'Public general config' } },
});

router.get('/general', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const cfg = await withTenantClient({ tenantId }, async (client) =>
      loadGeneralConfig(client, tenantId)
    );
    res.json({
      platform_name: cfg.platform_name,
      logo_url: cfg.logo_url,
      header_logo_url: cfg.header_logo_url,
      footer_logo_url: cfg.footer_logo_url,
      logo_width: cfg.logo_width,
      logo_height: cfg.logo_height,
      footer_logo_width: cfg.footer_logo_width,
      footer_logo_height: cfg.footer_logo_height,
      currency: cfg.currency,
      country: cfg.country,
      country_code: cfg.country_code,
      timezone: cfg.timezone,
      website_url: cfg.website_url,
      offline_bet_support: cfg.offline_bet_support,
      offline_payout: cfg.offline_payout,
      enable_language_selection: cfg.enable_language_selection,
      social: {
        facebook: cfg.social_facebook,
        telegram: cfg.social_telegram,
        tiktok: cfg.social_tiktok,
        instagram: cfg.social_instagram,
        twitter: cfg.social_twitter,
      },
      contact: {
        email: cfg.contact_email,
        phone: cfg.contact_phone,
      },
      support: {
        phone: cfg.support_phone,
        email: cfg.support_email,
      },
      underage_disclaimer: cfg.underage_disclaimer,
      about_us: cfg.about_us,
      terms_and_conditions: cfg.terms_and_conditions,
      footer_text: cfg.footer_text,
      static_banner_image_url: cfg.static_banner_image_url,
      static_banner_mobile_image_url: cfg.static_banner_mobile_image_url,
      static_banner_title: cfg.static_banner_title,
      static_banner_subtitle: cfg.static_banner_subtitle,
      static_banner_width: cfg.static_banner_width,
      static_banner_height: cfg.static_banner_height,
      slider_banner_width: cfg.slider_banner_width,
      slider_banner_height: cfg.slider_banner_height,
    });
  } catch (err) {
    next(err);
  }
});

async function readListSetting(
  tenantId: string,
  key: string
): Promise<unknown[]> {
  return withTenantClient({ tenantId }, async (client) => {
    const r = await client.query<{ value: unknown }>(
      `SELECT value FROM settings WHERE tenant_id = $1 AND key = $2 LIMIT 1`,
      [tenantId, key]
    );
    const v = r.rows[0]?.value;
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object' && Array.isArray((v as { items?: unknown[] }).items)) {
      return (v as { items: unknown[] }).items;
    }
    return [];
  });
}

swagger.registerPath({
  method: 'get',
  path: '/api/public/top-bets',
  summary: 'Public top-bets list (leagues featured on the lobby)',
  tags: ['Public'],
  responses: { '200': { description: 'Top bets list' } },
});

router.get('/top-bets', async (req, res, next) => {
  try {
    const tenantId = requireTenantId(req);
    const items = await readListSetting(tenantId, 'general.top_bets');
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

swagger.registerPath({
  method: 'get',
  path: '/api/public/top-matches',
  summary: 'Public top-matches list (featured matches on the home page)',
  tags: ['Public'],
  responses: { '200': { description: 'Top matches list' } },
});

router.get('/top-matches', async (req, res, next) => {
  try {
    const tenantId = requireTenantId(req);
    const items = await readListSetting(tenantId, 'general.top_matches');
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

swagger.registerPath({
  method: 'get',
  path: '/api/public/promotions',
  summary: 'Public promotions banners (hero carousel)',
  tags: ['Public'],
  responses: { '200': { description: 'Promotion banners' } },
});

router.get('/promotions', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const items = await readListSetting(tenantId, 'general.promotions');
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

swagger.registerPath({
  method: 'get',
  path: '/api/public/operation-hours',
  summary: 'Current open/closed status + configured window per day',
  tags: ['Public'],
  responses: { '200': { description: 'Operation hours' } },
});

router.get('/operation-hours', async (req, res, next) => {
  try {
    const tenantId = requireTenantId(req);
    const cfg = await withTenantClient({ tenantId }, async (client) =>
      loadGeneralConfig(client, tenantId)
    );
    res.json({
      open_now: isWithinOperationHours(cfg),
      enforce_bets: cfg.operation_hours_enforce_bets,
      timezone: cfg.timezone,
      hours: cfg.operation_hours,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/footer-links
 * Returns the admin-managed footer link groups (company, legal, sports) plus
 * copyright text and company description. Defaults to an empty object so the
 * user panel falls back to its built-in static lists gracefully.
 */
router.get('/footer-links', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const result = await withTenantClient({ tenantId }, async (client) => {
      const r = await client.query<{ value: unknown }>(
        `SELECT value FROM settings WHERE tenant_id = $1 AND key = $2 LIMIT 1`,
        [tenantId, 'general.footer_links']
      );
      return r.rows[0]?.value ?? {};
    });
    res.json(result && typeof result === 'object' ? result : {});
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/game-thumbnails
 * Returns the admin-managed game thumbnail overrides so the user panel can
 * replace default engine thumbnails without a code deploy.
 */
router.get('/game-thumbnails', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const items = await readListSetting(tenantId, 'general.game_thumbnails');
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/popular-games
 * Returns the admin-curated "Popular Games" list (Settings → General →
 * Popular Games) so the user panel home page can render its Popular Games
 * grid. Each entry references an existing lobby game by id.
 */
router.get('/popular-games', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const items = await readListSetting(tenantId, 'general.popular_games');
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/navbar
 * Returns admin-managed navigation menu items (main + more buckets).
 */
router.get('/navbar', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const items = await readListSetting(tenantId, 'general.navbar');
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/features
 * Returns admin-controlled feature flags that the user panel needs to
 * decide which UI elements to render:
 *   - cashout_enabled: whether the cashout feature is globally enabled
 *     (mirrors main.cashout.enabled). The user panel uses this to decide
 *     whether to show the "Cash Out" button on eligible tickets.
 *   - user_cancel_enabled: whether users may self-cancel pending tickets
 *     (mirrors settlement.config.allow_user_cancel). Defaults to false —
 *     the admin must explicitly enable it.
 *   - cancel_window_minutes: the cancel window (minutes before kickoff)
 *     from settlement.config, exposed for client-side display only. The
 *     backend always re-validates on the actual cancel request.
 */
/**
 * GET /api/public/maintenance
 * Returns whether the user-facing site is in maintenance mode and the
 * message to display. Used by the user panel to block betting / games.
 */
router.get('/maintenance', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const cfg = await withTenantClient({ tenantId }, (client) =>
      loadMaintenanceConfig(client, tenantId)
    );
    res.json({
      active: isMaintenanceActive(cfg),
      enabled: cfg.enabled,
      message: cfg.message,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/top-bonus-bar
 * Returns the slim auto-rotating promo strip config shown above the header on
 * the user panel (Settings → General → Top Bonus Bar). Defaults to a disabled,
 * empty config so the strip simply doesn't render until the admin turns it on.
 */
router.get('/top-bonus-bar', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const value = await withTenantClient({ tenantId }, async (client) => {
      const r = await client.query<{ value: unknown }>(
        `SELECT value FROM settings WHERE tenant_id = $1 AND key = $2 LIMIT 1`,
        [tenantId, 'general.top_bonus_bar']
      );
      return r.rows[0]?.value;
    });
    const cfg = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const items = Array.isArray(cfg.items) ? cfg.items : [];
    res.json({
      enabled: cfg.enabled === true,
      interval_seconds:
        typeof cfg.interval_seconds === 'number' && cfg.interval_seconds >= 2
          ? cfg.interval_seconds
          : 5,
      items,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/big-wins
 * Returns the "Big Wins" scrolling winners ticker config for the games page
 * (Settings → General → Big Wins). Defaults to a disabled, empty config so the
 * client can fall back to its own placeholder/mock data until the admin
 * configures real entries.
 */
router.get('/big-wins', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const value = await withTenantClient({ tenantId }, async (client) => {
      const r = await client.query<{ value: unknown }>(
        `SELECT value FROM settings WHERE tenant_id = $1 AND key = $2 LIMIT 1`,
        [tenantId, 'general.big_wins']
      );
      return r.rows[0]?.value;
    });
    const cfg = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const items = Array.isArray(cfg.items) ? cfg.items : [];
    res.json({
      enabled: cfg.enabled === true,
      speed_seconds:
        typeof cfg.speed_seconds === 'number' && cfg.speed_seconds >= 10
          ? cfg.speed_seconds
          : 40,
      items,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/announcement
 * Returns the announcement/welcome popup config so the user panel can show
 * the promo modal on the home page. When disabled we still return the row
 * with enabled=false so the client can simply not render anything.
 */
router.get('/announcement', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const cfg = await withTenantClient({ tenantId }, (client) =>
      loadAnnouncementConfig(client, tenantId)
    );
    res.json(cfg.enabled ? cfg : { enabled: false });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/first-deposit-bonus
 * Public-safe First Deposit (Welcome) bonus advert. Returns only the display
 * terms (never budgets, caps or per-user limits) so the promotions page can
 * show the offer to logged-out visitors. When disabled, returns enabled=false.
 */
router.get('/first-deposit-bonus', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const cfg = await withTenantClient({ tenantId }, (client) =>
      loadFirstDepositConfig(client, tenantId)
    );
    if (!cfg.is_enabled) {
      res.json({ enabled: false });
      return;
    }
    res.json({
      enabled: true,
      bonus_name: cfg.bonus_name,
      description: cfg.description,
      match_pct: cfg.match_pct,
      min_deposit: cfg.min_deposit,
      max_bonus: cfg.max_bonus,
      max_eligible_deposit: cfg.max_eligible_deposit,
      wagering_multiplier: cfg.wagering_multiplier,
      qualifying_bet_type: cfg.qualifying_bet_type,
      min_selections: cfg.min_selections,
      min_selection_odds: cfg.min_selection_odds,
      expires_in_days: cfg.expires_in_days,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/features', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const result = await withTenantClient({ tenantId }, async (client) => {
      const [mainCfgRow, settlementRow] = await Promise.all([
        client.query<{ value: unknown }>(
          `SELECT value FROM settings WHERE tenant_id = $1 AND key = 'main.config' LIMIT 1`,
          [tenantId]
        ),
        client.query<{ value: unknown }>(
          `SELECT value FROM settings WHERE tenant_id = $1 AND key = 'settlement.config' LIMIT 1`,
          [tenantId]
        ),
      ]);
      const mainCfg = (mainCfgRow.rows[0]?.value ?? {}) as Record<string, unknown>;
      const settlement = (settlementRow.rows[0]?.value ?? {}) as Record<string, unknown>;
      return {
        // cashout_enabled lives in main.config.cashout_enabled (the typed
        // block). The legacy main.cashout block is optional and only
        // carries the cashout rule thresholds, not the on/off toggle.
        cashout_enabled: mainCfg.cashout_enabled === true,
        user_cancel_enabled: settlement.allow_user_cancel === true,
        cancel_window_minutes:
          typeof settlement.cancel_window_minutes === 'number'
            ? settlement.cancel_window_minutes
            : 30,
      };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/auth-config
 * Public-safe notification/provider flags the user panel needs to decide
 * the auth UX:
 *   - otp_required: whether registration/login require an OTP step
 *     (true when any provider — SMS or Telegram — is enabled).
 *   - forgot_password_enabled: whether the "Forgot Password" entry should
 *     be shown (true when a provider can deliver the reset OTP).
 *   - sms_enabled / telegram_enabled / default_provider / otp_channel:
 *     informational so the UI can label the delivery channel.
 * No credentials or secrets are exposed.
 */
swagger.registerPath({
  method: 'get',
  path: '/api/public/auth-config',
  summary: 'Public auth/notification flags (OTP + forgot-password gating)',
  tags: ['Public'],
  responses: { '200': { description: 'Auth config flags' } },
});

router.get('/auth-config', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = requireTenantId(req);
    const settings = await loadNotificationSettings(tenantId);
    const cfg = deriveAuthConfig(settings);
    res.json({
      otp_required: cfg.otp_required,
      otp_channel: cfg.otp_channel,
      forgot_password_enabled: cfg.forgot_password_enabled,
      sms_enabled: cfg.sms_enabled,
      telegram_enabled: cfg.telegram_enabled,
      default_provider: cfg.default_provider,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
