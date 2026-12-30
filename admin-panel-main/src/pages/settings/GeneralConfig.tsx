import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DataTable } from '../../components/DataTable';
import { TabGroup } from '../../components/TabGroup';
import { Settings, Plus, Save, Trash2, Upload, ArrowUp, ArrowDown } from 'lucide-react';
import { toast } from '../../lib/toast';
import * as settingsApi from '../../lib/api/settings';
import * as paymentMethodsApi from '../../lib/api/payment-methods';
import * as gamePicksApi from '../../lib/api/gamePicks';
import * as adminGamesApi from '../../lib/api/games';
import { useAuthStore } from '../../store/auth';

/* -------------------------------------------------------------------------- */
/* Spec — Section 19                                                          */
/*                                                                            */
/* Every tab in this screen persists to one of the keys behind                */
/*    GET/PUT /api/admin/settings/general (-> settings.general.config),       */
/*    POST    /api/admin/settings/top-bets,                                   */
/*    POST    /api/admin/settings/top-matches,                                */
/*    POST    /api/admin/settings/promotions.                                 */
/*                                                                            */
/* The legacy Payment Methods read-only tab is preserved at the bottom so     */
/* the operator can still verify which gateways are wired up without          */
/* leaving this page.                                                         */
/* -------------------------------------------------------------------------- */

const defaultGeneral: settingsApi.GeneralConfig = {
  platform_name: '',
  logo_url: '',
  currency: 'ETB',
  country: '',
  country_code: '',
  timezone: 'Africa/Addis_Ababa',
  website_url: '',
  offline_bet_support: true,
  offline_payout: true,
  enable_language_selection: false,
  social_facebook: '',
  social_telegram: '',
  social_tiktok: '',
  social_instagram: '',
  social_twitter: '',
  contact_email: '',
  contact_phone: '',
  support_phone: '',
  support_email: '',
  underage_disclaimer: '',
  about_us: '',
  vip_threshold: 0,
  min_withdrawal: 0,
  max_withdrawal: 0,
  sms_events: [],
  sms_max_win_limit: 0,
  cashier_max_daily_cancel_volume: 0,
  cashier_max_stake_cancel: 0,
  cashier_cancel_window_minutes: 5,
  cashier_enable_withdraw_request: true,
  cashier_enable_duplicate_slip: false,
  cashier_max_duplicate_copies: 3,
  cashier_max_daily_cancel_count: 0,
  operation_hours: {},
  operation_hours_enforce_bets: false,
};

const defaultAnnouncement: settingsApi.AnnouncementConfig = {
  enabled: false,
  title: '',
  message: '',
  image_url: '',
  button_text: '',
  button_url: '',
  frequency: 'session',
};

const defaultTopBonusBar: settingsApi.TopBonusBarConfig = {
  enabled: false,
  interval_seconds: 5,
  items: [],
};

const defaultBigWins: settingsApi.BigWinsConfig = {
  enabled: false,
  speed_seconds: 40,
  items: [],
};

/**
 * Mask a winner phone for display, e.g. "251911223390" -> "2519******90".
 * Keeps the first 4 and last 2 digits, masking the middle. Leaves an
 * already-masked or too-short value untouched.
 */
const maskWinnerPhone = (raw: string): string => {
  const s = (raw ?? '').trim();
  if (!s || s.includes('*')) return s;
  const digits = s.replace(/\D/g, '');
  if (digits.length <= 6) return s;
  return `${digits.slice(0, 4)}${'*'.repeat(digits.length - 6)}${digits.slice(-2)}`;
};

/** Spec event codes for the SMS Config tab. Each toggle controls whether
 *  the backend's `sendSmsBestEffort` fires when the matching event occurs. */
const SMS_EVENT_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'registration_confirmation', label: 'Registration Confirmation' },
  { code: 'phone_confirmation', label: 'Phone Confirmation' },
  { code: 'password_reset', label: 'Password Reset' },
  { code: 'bet_placed', label: 'Bet Placed' },
  { code: 'bet_for_me_placed', label: 'Bet For Me Placed' },
  { code: 'branch_withdrawal', label: 'Branch Withdrawal' },
  { code: 'deposit_success', label: 'Deposit Success' },
  { code: 'bet_cancellation', label: 'Bet Cancellation' },
  { code: 'bet_win', label: 'Bet Win' },
  { code: 'branch_deposit', label: 'Branch Deposit' },
];

const DAYS: Array<{ key: keyof settingsApi.OperationHours; label: string }> = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
];

const DEFAULT_NAVBAR_ITEMS: settingsApi.NavbarItem[] = [
  { id: 'nav-home', label: 'Home', href: '/', bucket: 'main', is_active: true, display_order: 0 },
  { id: 'nav-games', label: 'Games', href: '/games', bucket: 'main', is_active: true, display_order: 1 },
  { id: 'nav-aviator', label: 'Aviator', href: '/games?play=aviator', bucket: 'main', is_active: true, display_order: 2 },
  { id: 'nav-jetx', label: 'JetX', href: '/games?play=jetx', bucket: 'main', is_active: true, display_order: 3 },
  { id: 'nav-fast-keno', label: 'Fast Keno', href: '/games?play=fast-keno', bucket: 'main', is_active: true, display_order: 4 },
  { id: 'nav-promotions', label: 'Promotion', href: '/promotions', bucket: 'main', is_active: true, display_order: 5 },
  { id: 'nav-more', label: 'More', href: '/more', bucket: 'more', is_active: true, display_order: 6 },
];

/** Built-in default Top Leagues. Pre-populated into the Top Leagues tab when
 *  nothing has been saved yet, so they are visible and individually deletable
 *  here, and adding a new league keeps them (the whole list is saved). League
 *  values are the exact provider names used by the user panel. */
const DEFAULT_TOP_LEAGUES: settingsApi.TopBetEntry[] = [
  { id: 'tl-1', league: 'England - Premier League', league_group: 'England', sport_type: 'Football' },
  { id: 'tl-2', league: 'Spain - LaLiga', league_group: 'Spain', sport_type: 'Football' },
  { id: 'tl-3', league: 'Italy - Serie A', league_group: 'Italy', sport_type: 'Football' },
  { id: 'tl-4', league: 'Germany - Bundesliga', league_group: 'Germany', sport_type: 'Football' },
  { id: 'tl-5', league: 'France - Ligue 1', league_group: 'France', sport_type: 'Football' },
  { id: 'tl-6', league: 'Portugal - Liga Portugal', league_group: 'Portugal', sport_type: 'Football' },
  { id: 'tl-7', league: 'Netherlands - Eredivisie', league_group: 'Netherlands', sport_type: 'Football' },
  { id: 'tl-8', league: 'Sweden - Superettan', league_group: 'Sweden', sport_type: 'Football' },
  { id: 'tl-9', league: 'Denmark - Superligaen', league_group: 'Denmark', sport_type: 'Football' },
  { id: 'tl-10', league: 'Belgium - First Division A', league_group: 'Belgium', sport_type: 'Football' },
  { id: 'tl-11', league: 'International Clubs - UEFA Champions League', league_group: 'UEFA', sport_type: 'Football' },
  { id: 'tl-12', league: 'International Clubs - UEFA Europa League', league_group: 'UEFA', sport_type: 'Football' },
];

function normalizeNavbarRows(rows: settingsApi.NavbarItem[]): settingsApi.NavbarItem[] {
  return rows.map((item, idx) => ({
    ...item,
    id: item.id || `n-${idx}`,
    label: String(item.label ?? '').trim(),
    href: String(item.href ?? '').trim(),
    bucket: item.bucket === 'more' ? 'more' : 'main',
    is_active: item.is_active !== false,
    display_order: idx,
  }));
}

export function GeneralConfig() {
  const isAuth = useAuthStore((s) => s.isAuthenticated);
  const [activeTab, setActiveTab] = useState('company');
  const [general, setGeneral] = useState<settingsApi.GeneralConfig>(defaultGeneral);
  const [announcement, setAnnouncement] = useState<settingsApi.AnnouncementConfig>(defaultAnnouncement);
  const [topBonusBar, setTopBonusBar] = useState<settingsApi.TopBonusBarConfig>(defaultTopBonusBar);
  const [newBonusTitle, setNewBonusTitle] = useState('');
  const [newBonusSubtitle, setNewBonusSubtitle] = useState('');
  const [newBonusImage, setNewBonusImage] = useState('');
  const [newBonusCta, setNewBonusCta] = useState('');
  const [bigWins, setBigWins] = useState<settingsApi.BigWinsConfig>(defaultBigWins);
  const [newWinPhone, setNewWinPhone] = useState('');
  const [newWinAmount, setNewWinAmount] = useState('');
  const [newWinGame, setNewWinGame] = useState('');
  const [topBets, setTopBets] = useState<settingsApi.TopBetEntry[]>([]);
  const [topMatches, setTopMatches] = useState<settingsApi.TopMatchEntry[]>([]);
  const [promotions, setPromotions] = useState<settingsApi.PromotionBanner[]>([]);
  const [gameThumbnails, setGameThumbnails] = useState<settingsApi.GameThumbnail[]>([]);
  const [popularGames, setPopularGames] = useState<settingsApi.PopularGame[]>([]);
  const [lobbyGames, setLobbyGames] = useState<adminGamesApi.LobbyGameOption[]>([]);
  const [newPopularGameId, setNewPopularGameId] = useState('');
  const [footerLinks, setFooterLinks] = useState<settingsApi.FooterLinks>({
    company_description: "Ethiopia's modern sports betting platform. Bet on football, basketball, and more. Fast payouts, secure accounts.",
    live_chat_text: 'Available 24/7',
    support_email: 'support@1birr.bet',
    telegram_link: 'https://t.me/1birr_support',
    show_18_plus_notice: true,
    notice_18_plus_text: '18+ Only',
    copyright_text: '',
    company_links: [
      { name: 'About Us', href: '/about' },
      { name: 'Careers', href: '/about' },
      { name: 'Responsible Gaming', href: '/rules' },
      { name: 'Press', href: '/about' },
    ],
    legal_links: [
      { name: 'Terms & Conditions', href: '/rules' },
      { name: 'Privacy Policy', href: '/privacy' },
      { name: 'Cookies Policy', href: '/cookies' },
      { name: 'Account Rules', href: '/account-rules' },
    ],
    sports_links: [
      { name: 'Football', href: '/' },
      { name: 'Basketball', href: '/' },
      { name: 'Tennis', href: '/' },
      { name: 'Cricket', href: '/' },
      { name: 'Volleyball', href: '/' },
    ],
    social_links: [
      { name: 'Telegram', href: 'https://t.me/1birr_support' },
      { name: 'Facebook', href: '#' },
      { name: 'Instagram', href: '#' },
      { name: 'YouTube', href: '#' },
    ],
  });
  const [methods, setMethods] = useState<paymentMethodsApi.PaymentMethodRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  /* Top-leagues entry form (saved under the legacy top-bets settings key) */
  const [newLeague, setNewLeague] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const [newSport, setNewSport] = useState('Football');
  /* All leagues present in the synchronized sports DB — the dropdown source. */
  const [availableLeagues, setAvailableLeagues] = useState<gamePicksApi.AvailableLeague[]>([]);

  /* Top-matches entry form */
  const [newMatch, setNewMatch] = useState('');
  const [newMatchLeague, setNewMatchLeague] = useState('');
  const [newMatchCountry, setNewMatchCountry] = useState('');
  const [newMatchSchedule, setNewMatchSchedule] = useState('');

  /* Promotions entry form */
  const [newPromoTitle, setNewPromoTitle] = useState('');
  const [newPromoImage, setNewPromoImage] = useState('');
  const [newPromoBonus, setNewPromoBonus] = useState('');
  const [newPromoDesc, setNewPromoDesc] = useState('');
  const [newPromoCta, setNewPromoCta] = useState('');
  const [newPromoWidth, setNewPromoWidth] = useState('');
  const [newPromoHeight, setNewPromoHeight] = useState('');

  /* Game thumbnails entry form */
  const [newThumbGameId, setNewThumbGameId] = useState('');
  const [newThumbGameName, setNewThumbGameName] = useState('');
  const [newThumbUrl, setNewThumbUrl] = useState('');
  const [newThumbPromoUrl, setNewThumbPromoUrl] = useState('');
  const [navbarItems, setNavbarItems] = useState<settingsApi.NavbarItem[]>([]);
  const [newNavbarLabel, setNewNavbarLabel] = useState('');
  const [newNavbarHref, setNewNavbarHref] = useState('');
  const [newNavbarBucket, setNewNavbarBucket] = useState<'main' | 'more'>('main');
  const [editingNavbarId, setEditingNavbarId] = useState<string | null>(null);

  const load = async () => {
    if (!isAuth) return;
    setLoading(true);
    try {
      const [generalRes, announcementRes, topBonusBarRes, bigWinsRes, betsRes, matchesRes, promosRes, footerRes, thumbsRes, navbarRes, methodsRes, leaguesRes, popularRes, lobbyGamesRes] =
        await Promise.all([
          settingsApi.getGeneralConfig().catch(() => ({} as settingsApi.GeneralConfig)),
          settingsApi.getAnnouncementConfig().catch(() => ({} as settingsApi.AnnouncementConfig)),
          settingsApi.getTopBonusBar().catch(() => ({} as settingsApi.TopBonusBarConfig)),
          settingsApi.getBigWins().catch(() => ({} as settingsApi.BigWinsConfig)),
          settingsApi.listTopBets().catch(() => ({ items: [] })),
          settingsApi.listTopMatches().catch(() => ({ items: [] })),
          settingsApi.listPromotions().catch(() => ({ items: [] })),
          settingsApi.getFooterLinks().catch(() => null),
          settingsApi.listGameThumbnails().catch(() => ({ items: [] })),
          settingsApi.listNavbarItems().catch(() => ({ items: [] })),
          paymentMethodsApi.listPaymentMethods().catch(() => ({ items: [] })),
          gamePicksApi
            .listAvailableLeagues(undefined, 5000)
            .catch(() => [] as gamePicksApi.AvailableLeague[]),
          settingsApi.listPopularGames().catch(() => ({ items: [] as settingsApi.PopularGame[] })),
          adminGamesApi.listPublicLobbyGames().catch(() => [] as adminGamesApi.LobbyGameOption[]),
        ]);
      setGeneral({ ...defaultGeneral, ...(generalRes ?? {}) });
      setAnnouncement({ ...defaultAnnouncement, ...(announcementRes ?? {}) });
      setTopBonusBar({
        ...defaultTopBonusBar,
        ...(topBonusBarRes ?? {}),
        items: Array.isArray(topBonusBarRes?.items)
          ? topBonusBarRes.items.map((r, i) => ({ ...r, id: r.id || `tbb-${i}` }))
          : [],
      });
      setBigWins({
        ...defaultBigWins,
        ...(bigWinsRes ?? {}),
        items: Array.isArray(bigWinsRes?.items)
          ? bigWinsRes.items.map((r, i) => ({ ...r, id: r.id || `bw-${i}` }))
          : [],
      });
      const savedTopBets = (betsRes.items ?? []).map((r, i) => ({ ...r, id: r.id || `b-${i}` }));
      // Nothing saved yet → show the built-in defaults so the admin can see
      // and manage them; the first add/remove persists the whole list.
      setTopBets(savedTopBets.length > 0 ? savedTopBets : DEFAULT_TOP_LEAGUES);
      setTopMatches(
        (matchesRes.items ?? []).map((r, i) => ({ ...r, id: r.id || `m-${i}` }))
      );
      setPromotions((promosRes.items ?? []).map((r, i) => ({ ...r, id: r.id || `p-${i}` })));
      if (footerRes && typeof footerRes === 'object') {
        // Merge saved values over the defaults (so empty-saved fields keep defaults)
        setFooterLinks((prev) => ({ ...prev, ...footerRes }));
      }
      setGameThumbnails(
        (thumbsRes.items ?? []).map((r, i) => ({ ...r, id: r.id || `t-${i}` }))
      );
      setPopularGames(
        (popularRes.items ?? []).map((r, i) => ({ ...r, id: r.id || `pg-${i}` }))
      );
      setLobbyGames(lobbyGamesRes ?? []);
      const loadedNavbar = normalizeNavbarRows(navbarRes.items ?? []);
      setNavbarItems(loadedNavbar.length > 0 ? loadedNavbar : DEFAULT_NAVBAR_ITEMS);
      setMethods(methodsRes.items ?? []);
      setAvailableLeagues(
        (leaguesRes ?? []).slice().sort((a, b) => a.league.localeCompare(b.league))
      );
    } catch (err) {
      toast(`Failed to load settings: ${(err as Error)?.message ?? err}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuth]);

  /* ------------------------------------------------------------------------ */
  /* Persistence helpers — every save targets the spec endpoint directly.     */
  /* ------------------------------------------------------------------------ */

  const saveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const out = await settingsApi.updateGeneralConfig(general);
      setGeneral({ ...defaultGeneral, ...(out ?? general) });
      toast('General settings saved.');
    } catch (err) {
      toast(`Save failed: ${(err as Error)?.message ?? err}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const out = await settingsApi.updateAnnouncementConfig(announcement);
      setAnnouncement({ ...defaultAnnouncement, ...(out ?? announcement) });
      toast('Announcement popup saved.');
    } catch (err) {
      toast(`Save failed: ${(err as Error)?.message ?? err}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Persist the whole Top Bonus Bar config (toggle, interval and items).
  // Items keep local-only `id`s for the table key; they round-trip fine.
  const persistTopBonusBar = async (next: settingsApi.TopBonusBarConfig) => {
    setSaving(true);
    try {
      // Re-compress any oversized stored banner image (e.g. one uploaded before
      // compression existed) so the whole payload stays small and saves reliably.
      const items = await Promise.all(
        (next.items ?? []).map(async (it, i) => ({
          ...it,
          display_order: i,
          image_url:
            it.image_url && it.image_url.startsWith('data:') && it.image_url.length > 150_000
              ? await downscaleDataUrl(it.image_url, 1200, 0.85)
              : it.image_url,
        })),
      );
      const payload: settingsApi.TopBonusBarConfig = {
        enabled: !!next.enabled,
        interval_seconds: Math.min(120, Math.max(2, Number(next.interval_seconds) || 5)),
        items,
      };
      const out = await settingsApi.updateTopBonusBar(payload);
      const saved = out ?? payload;
      setTopBonusBar({
        ...defaultTopBonusBar,
        ...saved,
        items: (saved.items ?? []).map((r, i) => ({ ...r, id: r.id || `tbb-${i}` })),
      });
      toast('Top bonus bar saved.');
    } catch (err) {
      toast(`Save failed: ${(err as Error)?.message ?? err}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Persist the whole Big Wins config (toggle, scroll speed and winner items).
  const persistBigWins = async (next: settingsApi.BigWinsConfig) => {
    setSaving(true);
    try {
      const payload: settingsApi.BigWinsConfig = {
        enabled: !!next.enabled,
        speed_seconds: Math.min(600, Math.max(10, Number(next.speed_seconds) || 40)),
        items: (next.items ?? []).map((it, i) => ({ ...it, display_order: i })),
      };
      const out = await settingsApi.updateBigWins(payload);
      const saved = out ?? payload;
      setBigWins({
        ...defaultBigWins,
        ...saved,
        items: (saved.items ?? []).map((r, i) => ({ ...r, id: r.id || `bw-${i}` })),
      });
      toast('Big Wins saved.');
    } catch (err) {
      toast(`Save failed: ${(err as Error)?.message ?? err}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const persistTopBets = async (rows: settingsApi.TopBetEntry[]) => {
    setTopBets(rows);
    try {
      await settingsApi.saveTopBets(rows);
    } catch (err) {
      toast(`Failed to save top bets: ${(err as Error)?.message ?? err}`, 'error');
    }
  };

  const persistTopMatches = async (rows: settingsApi.TopMatchEntry[]) => {
    setTopMatches(rows);
    try {
      await settingsApi.saveTopMatches(rows);
    } catch (err) {
      toast(`Failed to save top matches: ${(err as Error)?.message ?? err}`, 'error');
    }
  };

  const persistPromotions = async (rows: settingsApi.PromotionBanner[]) => {
    setPromotions(rows);
    try {
      // Shrink any oversized base64 banner so several banners fit under the
      // reverse-proxy body limit (otherwise the POST fails with "Failed to fetch").
      const compressed = await Promise.all(
        rows.map(async (r) => ({
          ...r,
          image_url:
            r.image_url && r.image_url.startsWith('data:') && r.image_url.length > 150_000
              ? await downscaleDataUrl(r.image_url, 1440, 0.85)
              : r.image_url,
        })),
      );
      await settingsApi.savePromotions(compressed);
    } catch (err) {
      toast(`Failed to save promotions: ${(err as Error)?.message ?? err}`, 'error');
    }
  };

  const persistFooterLinks = async (data: settingsApi.FooterLinks) => {
    setFooterLinks(data);
    try {
      await settingsApi.saveFooterLinks(data);
      toast('Footer content saved.');
    } catch (err) {
      toast(`Failed to save footer content: ${(err as Error)?.message ?? err}`, 'error');
    }
  };

  const persistGameThumbnails = async (rows: settingsApi.GameThumbnail[]) => {
    setGameThumbnails(rows);
    try {
      await settingsApi.saveGameThumbnails(rows);
    } catch (err) {
      toast(`Failed to save game thumbnails: ${(err as Error)?.message ?? err}`, 'error');
    }
  };

  const persistPopularGames = async (rows: settingsApi.PopularGame[]) => {
    setPopularGames(rows);
    try {
      await settingsApi.savePopularGames(rows);
    } catch (err) {
      toast(`Failed to save popular games: ${(err as Error)?.message ?? err}`, 'error');
    }
  };

  const persistNavbarItems = async (rows: settingsApi.NavbarItem[]) => {
    const previous = navbarItems;
    const normalized = normalizeNavbarRows(rows);
    setNavbarItems(normalized);
    try {
      const saved = await settingsApi.saveNavbarItems(normalized);
      setNavbarItems((saved.items ?? normalized).map((item, idx) => ({
        ...item,
        id: item.id || `n-${idx}`,
      })));
      toast('Navbar settings saved.');
    } catch (err) {
      setNavbarItems(previous);
      toast(`Failed to save navbar settings: ${(err as Error)?.message ?? err}`, 'error');
    }
  };

  const toggleSmsEvent = (code: string) => {
    setGeneral((p) => {
      const set = new Set((p.sms_events ?? []).map((s) => s.toLowerCase()));
      if (set.has(code)) set.delete(code);
      else set.add(code);
      return { ...p, sms_events: Array.from(set) };
    });
  };

  const updateDayHours = (
    day: keyof settingsApi.OperationHours,
    patch: Partial<settingsApi.OperationHoursDay>
  ) => {
    setGeneral((p) => {
      const hours = { ...(p.operation_hours ?? {}) };
      const current = hours[day] ?? { open: '09:00', close: '23:00' };
      hours[day] = { ...current, ...patch };
      return { ...p, operation_hours: hours };
    });
  };

  const tabs = [
    { id: 'company', label: 'Company Info' },
    { id: 'header-banner', label: 'Header & Banner Settings' },
    { id: 'footer-settings', label: 'Footer Settings' },
    { id: 'navbar-settings', label: 'Navbar Settings' },
    { id: 'game-thumbnails', label: 'Game Thumbnails' },
    { id: 'popular-games', label: 'Popular Games' },
    { id: 'top-bets', label: 'Top Leagues' },
    { id: 'top-matches', label: 'Top Matches' },
    { id: 'announcement', label: 'Announcement Popup' },
    { id: 'top-bonus-bar', label: 'Top Bonus Bar' },
    { id: 'big-wins', label: 'Big Wins' },
    { id: 'sms', label: 'SMS Config' },
    { id: 'cashier', label: 'Cashier Config' },
    { id: 'hours', label: 'Operation Hours' },
    { id: 'payment', label: 'Payment Methods' },
  ];

  const methodRows = useMemo(
    () =>
      methods.map((m) => ({
        id: m.id,
        name: m.display_name || m.provider,
        channels: m.channels.join(', '),
        currencies: m.currencies.join(', '),
        status: m.is_active ? 'Active' : 'Inactive',
      })),
    [methods]
  );

  const enabledSms = new Set((general.sms_events ?? []).map((s) => s.toLowerCase()));

  return (
    <div className="space-y-6">
      <div className="flex items-center space-x-3">
        <Settings className="h-8 w-8 text-gray-600" />
        <h1 className="text-2xl font-semibold text-gray-900">General Settings</h1>
      </div>

      <TabGroup tabs={tabs} activeTab={activeTab} onTabChange={setActiveTab} />

      {/* ------------------------------------------------------------------ */
        /* Company Info                                                       */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'company' && (
        <div className="bg-white rounded-lg shadow p-6">
          <p className="text-xs text-gray-500 mb-4">
            Mapped to <code>GET/PUT /api/admin/settings/general</code>. These values feed the user
            panel header, cashier panel branding, language toggle, support contacts, social
            footer, age disclaimer, and the public <code>GET /api/public/general</code> endpoint.
          </p>
          <form onSubmit={saveGeneral} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <Field label="Platform name" value={general.platform_name ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, platform_name: v }))} placeholder="1birr.bet" />
            <Field label="Currency" value={general.currency ?? 'ETB'} onChange={(v) => setGeneral((p) => ({ ...p, currency: v }))} placeholder="ETB" />
            <Field label="Country" value={general.country ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, country: v }))} placeholder="Ethiopia" />
            <Field label="Country code" value={general.country_code ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, country_code: v }))} placeholder="ET" />
            <Field label="Website URL" value={general.website_url ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, website_url: v }))} placeholder="https://1birr.bet" />
            <ImageUploadField label="Logo" value={general.logo_url ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, logo_url: v }))} placeholder="https://cdn.example.com/logo.png" />
            <Field label="Timezone" value={general.timezone ?? 'Africa/Addis_Ababa'} onChange={(v) => setGeneral((p) => ({ ...p, timezone: v }))} />
            <ToggleField
              label="Offline Bet Support (enables Cashier Panel)"
              value={Boolean(general.offline_bet_support)}
              onChange={(v) => setGeneral((p) => ({ ...p, offline_bet_support: v }))}
            />
            <ToggleField
              label="Offline Payout (cashiers pay winning tickets)"
              value={Boolean(general.offline_payout)}
              onChange={(v) => setGeneral((p) => ({ ...p, offline_payout: v }))}
            />
            <ToggleField
              label="Enable Language Selection"
              value={Boolean(general.enable_language_selection)}
              onChange={(v) => setGeneral((p) => ({ ...p, enable_language_selection: v }))}
            />

            <SectionHeader title="Social Links" />
            <Field label="Facebook" value={general.social_facebook ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, social_facebook: v }))} />
            <Field label="Telegram" value={general.social_telegram ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, social_telegram: v }))} />
            <Field label="TikTok" value={general.social_tiktok ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, social_tiktok: v }))} />
            <Field label="Instagram" value={general.social_instagram ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, social_instagram: v }))} />
            <Field label="Twitter / X" value={general.social_twitter ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, social_twitter: v }))} />

            <SectionHeader title="Contact" />
            <Field label="Contact email" value={general.contact_email ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, contact_email: v }))} />
            <Field label="Contact phone" value={general.contact_phone ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, contact_phone: v }))} />
            <Field label="Support email" value={general.support_email ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, support_email: v }))} />
            <Field label="Support phone" value={general.support_phone ?? ''} onChange={(v) => setGeneral((p) => ({ ...p, support_phone: v }))} />

            <SectionHeader title="Disclaimers" />
            <label className="md:col-span-2 space-y-1">
              <span className="text-gray-700">Underage Disclaimer</span>
              <textarea
                rows={2}
                value={general.underage_disclaimer ?? ''}
                onChange={(e) => setGeneral((p) => ({ ...p, underage_disclaimer: e.target.value }))}
                className="w-full rounded-md border-gray-300"
                placeholder="No persons under 18 years of age are permitted to bet on this site."
              />
            </label>
            <label className="md:col-span-2 space-y-1">
              <span className="text-gray-700">About Us</span>
              <textarea
                rows={4}
                value={general.about_us ?? ''}
                onChange={(e) => setGeneral((p) => ({ ...p, about_us: e.target.value }))}
                className="w-full rounded-md border-gray-300"
              />
            </label>

            <SectionHeader title="Website Content" />
            <label className="md:col-span-2 space-y-1">
              <span className="text-gray-700">Terms &amp; Conditions</span>
              <textarea
                rows={8}
                value={general.terms_and_conditions ?? ''}
                onChange={(e) => setGeneral((p) => ({ ...p, terms_and_conditions: e.target.value }))}
                className="w-full rounded-md border-gray-300"
                placeholder="Full terms & conditions text shown on the user panel (Terms page and Promotions page)."
              />
            </label>
            <label className="md:col-span-2 space-y-1">
              <span className="text-gray-700">Footer Content</span>
              <textarea
                rows={3}
                value={general.footer_text ?? ''}
                onChange={(e) => setGeneral((p) => ({ ...p, footer_text: e.target.value }))}
                className="w-full rounded-md border-gray-300"
                placeholder="Short description rendered in the user-panel footer."
              />
            </label>

            <div className="md:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={saving || loading}
                className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
              >
                <Save className="h-4 w-4 mr-2" />
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>

        </div>
      )}

      {activeTab === 'footer-settings' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-5">
          <h3 className="text-base font-semibold text-gray-800">Footer Settings</h3>
          <p className="text-xs text-gray-500">
            These fields are based on the current footer structure used on the user panel.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <label className="space-y-1">
              <span className="text-gray-700 font-medium">Company Description</span>
              <textarea
                rows={2}
                value={footerLinks.company_description ?? ''}
                onChange={(e) => setFooterLinks((p) => ({ ...p, company_description: e.target.value }))}
                className="w-full rounded-md border-gray-300"
              />
            </label>
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-gray-700 font-medium">Email Support</span>
                <input
                  type="email"
                  value={footerLinks.support_email ?? ''}
                  onChange={(e) => setFooterLinks((p) => ({ ...p, support_email: e.target.value }))}
                  className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
                  placeholder="support@1birr.bet"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-gray-700 font-medium">Telegram Support</span>
                <input
                  type="text"
                  value={footerLinks.telegram_link ?? ''}
                  onChange={(e) => setFooterLinks((p) => ({ ...p, telegram_link: e.target.value }))}
                  className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
                  placeholder="https://t.me/1birr_support"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-gray-700 font-medium">Live Chat Text</span>
                <input
                  type="text"
                  value={footerLinks.live_chat_text ?? ''}
                  onChange={(e) => setFooterLinks((p) => ({ ...p, live_chat_text: e.target.value }))}
                  className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-gray-700 font-medium">Copyright Text</span>
                <input
                  type="text"
                  value={footerLinks.copyright_text ?? ''}
                  onChange={(e) => setFooterLinks((p) => ({ ...p, copyright_text: e.target.value }))}
                  className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
                />
              </label>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <label className="block space-y-1">
              <span className="text-gray-700 font-medium">18+ Notice Text</span>
              <input
                type="text"
                value={footerLinks.notice_18_plus_text ?? ''}
                onChange={(e) => setFooterLinks((p) => ({ ...p, notice_18_plus_text: e.target.value }))}
                className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
                placeholder="18+ Only"
              />
            </label>
            <ToggleField
              label="Show 18+ Notice Badge"
              value={footerLinks.show_18_plus_notice !== false}
              onChange={(v) => setFooterLinks((p) => ({ ...p, show_18_plus_notice: v }))}
            />
          </div>
          <FooterLinkEditor
            label="Follow Us Links (Social Media Links)"
            items={(footerLinks.social_links ?? []) as settingsApi.FooterLinkItem[]}
            onChange={(items) => setFooterLinks((p) => ({ ...p, social_links: items }))}
          />
          {(
            [
              { key: 'company_links', label: 'Company Links' },
              { key: 'legal_links', label: 'Legal Links' },
              { key: 'sports_links', label: 'Sports Links' },
            ] as const
          ).map(({ key, label }) => (
            <FooterLinkEditor
              key={key}
              label={label}
              items={(footerLinks[key] ?? []) as settingsApi.FooterLinkItem[]}
              onChange={(items) => setFooterLinks((p) => ({ ...p, [key]: items }))}
            />
          ))}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void persistFooterLinks(footerLinks)}
              className="inline-flex items-center px-4 py-2 rounded-md bg-green-600 text-white"
            >
              <Save className="h-4 w-4 mr-2" /> Save Footer Settings
            </button>
          </div>
        </div>
      )}

      {activeTab === 'navbar-settings' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <h3 className="text-base font-semibold text-gray-800">Navbar Settings</h3>
          <p className="text-xs text-gray-500">
            Manage main and more navigation items dynamically without changing the existing navbar layout.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
            <input value={newNavbarLabel} onChange={(e) => setNewNavbarLabel(e.target.value)} placeholder="Menu name" className="rounded-md border-gray-300" />
            <input value={newNavbarHref} onChange={(e) => setNewNavbarHref(e.target.value)} placeholder="Link (e.g. /games)" className="rounded-md border-gray-300" />
            <select value={newNavbarBucket} onChange={(e) => setNewNavbarBucket(e.target.value as 'main' | 'more')} className="rounded-md border-gray-300">
              <option value="main">Main Nav</option>
              <option value="more">More Menu</option>
            </select>
            <button
              onClick={() => {
                if (!newNavbarLabel.trim() || !newNavbarHref.trim()) return;
                if (editingNavbarId) {
                  void persistNavbarItems(
                    navbarItems.map((item) =>
                      item.id === editingNavbarId
                        ? {
                            ...item,
                            label: newNavbarLabel.trim(),
                            href: newNavbarHref.trim(),
                            bucket: newNavbarBucket,
                          }
                        : item
                    )
                  );
                } else {
                  void persistNavbarItems([
                    ...navbarItems,
                    {
                      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                      label: newNavbarLabel.trim(),
                      href: newNavbarHref.trim(),
                      bucket: newNavbarBucket,
                      is_active: true,
                      display_order: navbarItems.length,
                    },
                  ]);
                }
                setEditingNavbarId(null);
                setNewNavbarLabel('');
                setNewNavbarHref('');
              }}
              className="inline-flex items-center justify-center px-4 py-2 rounded-md bg-blue-600 text-white"
            >
              <Plus className="h-4 w-4 mr-1" /> {editingNavbarId ? 'Update' : 'Add'}
            </button>
            {editingNavbarId && (
              <button
                type="button"
                className="inline-flex items-center justify-center px-4 py-2 rounded-md border border-gray-300 text-gray-700"
                onClick={() => {
                  setEditingNavbarId(null);
                  setNewNavbarLabel('');
                  setNewNavbarHref('');
                  setNewNavbarBucket('main');
                }}
              >
                Cancel
              </button>
            )}
          </div>
          <DataTable
            columns={[
              { header: 'Name', accessor: 'label' as const },
              { header: 'Link', accessor: 'href' as const },
              { header: 'Bucket', accessor: 'bucket' as const },
              {
                header: 'Enabled',
                accessor: 'is_active' as const,
                render: (value: boolean, row: settingsApi.NavbarItem) => (
                  <input
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(e) => void persistNavbarItems(navbarItems.map((i) => i.id === row.id ? { ...i, is_active: e.target.checked } : i))}
                  />
                ),
              },
              {
                header: 'Order',
                accessor: 'display_order' as const,
                render: (_v, row: settingsApi.NavbarItem) => (
                  <div className="flex gap-2">
                    <button
                      className="text-xs px-2 py-1 border rounded"
                      onClick={() => {
                        const idx = navbarItems.findIndex((x) => x.id === row.id);
                        if (idx <= 0) return;
                        const copy = [...navbarItems];
                        [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                        void persistNavbarItems(copy.map((x, i) => ({ ...x, display_order: i })));
                      }}
                    >
                      Up
                    </button>
                    <button
                      className="text-xs px-2 py-1 border rounded"
                      onClick={() => {
                        const idx = navbarItems.findIndex((x) => x.id === row.id);
                        if (idx < 0 || idx >= navbarItems.length - 1) return;
                        const copy = [...navbarItems];
                        [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                        void persistNavbarItems(copy.map((x, i) => ({ ...x, display_order: i })));
                      }}
                    >
                      Down
                    </button>
                  </div>
                ),
              },
              {
                header: 'Action',
                accessor: 'id' as const,
                render: (value: string) => (
                  <div className="flex items-center gap-2">
                    <button
                      className="text-blue-600 text-xs px-2 py-1 border rounded"
                      onClick={() => {
                        const target = navbarItems.find((n) => n.id === value);
                        if (!target) return;
                        setEditingNavbarId(target.id || null);
                        setNewNavbarLabel(target.label || '');
                        setNewNavbarHref(target.href || '');
                        setNewNavbarBucket(target.bucket === 'more' ? 'more' : 'main');
                      }}
                    >
                      Edit
                    </button>
                    <button className="text-red-600" onClick={() => void persistNavbarItems(navbarItems.filter((n) => n.id !== value))}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ),
              },
            ]}
            data={navbarItems}
          />
        </div>
      )}

      {/* Banner Slider tab removed — use existing Promotions tab instead */}
      {activeTab === 'banners-removed' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            These banners feed the homepage slider on the user panel. Changes take effect
            immediately. Each banner needs a title and an image URL. Enable/disable individual
            banners without deleting them. Saved to{' '}
            <code>POST /api/admin/settings/promotions</code> (same key as Promotions page).
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={newPromoTitle}
              onChange={(e) => setNewPromoTitle(e.target.value)}
              placeholder="Banner title (e.g. WIN UP TO 360,000)"
              className="rounded-md border-gray-300"
            />
            <input
              value={newPromoImage}
              onChange={(e) => setNewPromoImage(e.target.value)}
              placeholder="Image URL (desktop/mobile)"
              className="rounded-md border-gray-300"
            />
            <input
              value={newPromoCta}
              onChange={(e) => setNewPromoCta(e.target.value)}
              placeholder="CTA URL (optional, e.g. /games)"
              className="rounded-md border-gray-300"
            />
            <input
              value={newPromoBonus}
              onChange={(e) => setNewPromoBonus(e.target.value)}
              placeholder="Bonus type (optional)"
              className="rounded-md border-gray-300"
            />
          </div>
          <label className="block">
            <span className="text-xs text-gray-600">Description (optional)</span>
            <textarea
              rows={2}
              value={newPromoDesc}
              onChange={(e) => setNewPromoDesc(e.target.value)}
              className="w-full rounded-md border-gray-300"
              placeholder="Short description shown below the banner title"
            />
          </label>
          <button
            onClick={() => {
              if (!newPromoTitle.trim() || !newPromoImage.trim()) return;
              void persistPromotions([
                ...promotions,
                {
                  id: String(Date.now()),
                  title: newPromoTitle.trim(),
                  image_url: newPromoImage.trim(),
                  bonus_type: newPromoBonus.trim() || undefined,
                  description: newPromoDesc.trim() || undefined,
                  cta_url: newPromoCta.trim() || undefined,
                  is_active: true,
                  display_order: promotions.length,
                },
              ]);
              setNewPromoTitle('');
              setNewPromoImage('');
              setNewPromoBonus('');
              setNewPromoDesc('');
              setNewPromoCta('');
            }}
            className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white"
          >
            <Plus className="h-4 w-4 mr-2" /> Add Banner
          </button>
          <DataTable
            columns={[
              { header: 'Title', accessor: 'title' as const },
              {
                header: 'Image',
                accessor: 'image_url' as const,
                render: (value: string) => (
                  <img src={value} alt="" className="h-10 w-20 object-cover rounded" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                ),
              },
              { header: 'Description', accessor: 'description' as const },
              {
                header: 'Active',
                accessor: 'is_active' as const,
                render: (value: boolean, row: settingsApi.PromotionBanner) => (
                  <input
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(e) =>
                      void persistPromotions(
                        promotions.map((p) =>
                          p.id === row.id ? { ...p, is_active: e.target.checked } : p
                        )
                      )
                    }
                  />
                ),
              },
              {
                header: 'Action',
                accessor: 'id' as const,
                render: (value: string) => (
                  <button
                    className="text-red-600"
                    onClick={() => void persistPromotions(promotions.filter((r) => r.id !== value))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ),
              },
            ]}
            data={promotions}
          />
        </div>
      )}

      

      {/* ------------------------------------------------------------------ */
        /* Game Thumbnails                                                    */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'game-thumbnails' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            Override the default thumbnail shown for any game in the user panel lobby.
            Enter the <em>game_id</em> (e.g. <code>aviator</code>, <code>fast-keno</code>) and
            a custom image URL. Saved to{' '}
            <code>POST /api/admin/settings/game-thumbnails</code> and consumed immediately
            by the user panel Games page.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={newThumbGameId}
              onChange={(e) => setNewThumbGameId(e.target.value)}
              placeholder="Game ID (e.g. aviator, fast-keno, jetx)"
              className="rounded-md border-gray-300"
            />
            <input
              value={newThumbGameName}
              onChange={(e) => setNewThumbGameName(e.target.value)}
              placeholder="Game name (display label)"
              className="rounded-md border-gray-300"
            />
          </div>
          <ImageUploadField
            label="Thumbnail Image"
            value={newThumbUrl}
            onChange={setNewThumbUrl}
            placeholder="Upload a local image or paste a URL"
          />
          <ImageUploadField
            label="Promo / Banner Image (optional)"
            value={newThumbPromoUrl}
            onChange={setNewThumbPromoUrl}
            placeholder="Upload a local image or paste a URL"
          />
          <button
            onClick={() => {
              if (!newThumbGameId.trim() || !newThumbUrl.trim()) return;
              void persistGameThumbnails([
                ...gameThumbnails,
                {
                  id: String(Date.now()),
                  game_id: newThumbGameId.trim(),
                  game_name: newThumbGameName.trim() || newThumbGameId.trim(),
                  thumbnail_url: newThumbUrl.trim(),
                  promo_url: newThumbPromoUrl.trim() || undefined,
                  is_active: true,
                  display_order: gameThumbnails.length,
                },
              ]);
              setNewThumbGameId('');
              setNewThumbGameName('');
              setNewThumbUrl('');
              setNewThumbPromoUrl('');
            }}
            className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white"
          >
            <Plus className="h-4 w-4 mr-2" /> Add Thumbnail
          </button>
          <DataTable
            columns={[
              { header: 'Game ID', accessor: 'game_id' as const },
              { header: 'Name', accessor: 'game_name' as const },
              {
                header: 'Thumbnail',
                accessor: 'thumbnail_url' as const,
                render: (value: string) => (
                  <img src={value} alt="" className="h-10 w-16 object-cover rounded" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                ),
              },
              {
                header: 'Active',
                accessor: 'is_active' as const,
                render: (value: boolean, row: settingsApi.GameThumbnail) => (
                  <input
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(e) =>
                      void persistGameThumbnails(
                        gameThumbnails.map((t) =>
                          t.id === row.id ? { ...t, is_active: e.target.checked } : t
                        )
                      )
                    }
                  />
                ),
              },
              {
                header: 'Action',
                accessor: 'id' as const,
                render: (value: string) => (
                  <button
                    className="text-red-600"
                    onClick={() => void persistGameThumbnails(gameThumbnails.filter((r) => r.id !== value))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ),
              },
            ]}
            data={gameThumbnails}
          />
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Popular Games                                                      */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'popular-games' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            Curate the games shown in the user panel home page{' '}
            <strong>Popular Games</strong> section. Pick from the existing lobby games
            (internal engine, external providers and catalog) — the games themselves and
            their play/launch behaviour are unchanged. Up to 10 active games are shown on
            the home page, in the order below. Saved to{' '}
            <code>POST /api/admin/settings/popular-games</code> and consumed immediately by
            the user panel.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select
              value={newPopularGameId}
              onChange={(e) => setNewPopularGameId(e.target.value)}
              className="md:col-span-3 rounded-md border-gray-300"
            >
              <option value="">Select a game…</option>
              {lobbyGames
                .filter((g) => !popularGames.some((r) => r.game_id.toLowerCase() === g.id.toLowerCase()))
                .map((g) => (
                  <option key={`${g.source}-${g.id}`} value={g.id}>
                    {g.name} — {g.provider || g.source}
                  </option>
                ))}
            </select>
            <button
              onClick={() => {
                const g = lobbyGames.find((x) => x.id === newPopularGameId);
                if (!g) return;
                void persistPopularGames([
                  ...popularGames,
                  {
                    id: String(Date.now()),
                    game_id: g.id,
                    game_name: g.name,
                    thumbnail_url: g.thumbnail_url,
                    source: g.source,
                    is_active: true,
                    display_order: popularGames.length,
                  },
                ]);
                setNewPopularGameId('');
              }}
              className="inline-flex items-center justify-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
              disabled={!newPopularGameId}
            >
              <Plus className="h-4 w-4 mr-2" /> Add
            </button>
          </div>
          {lobbyGames.length === 0 && (
            <p className="text-xs text-amber-600">
              No lobby games loaded yet — make sure games are configured, then reload this page.
            </p>
          )}
          <p className="text-xs text-gray-500">
            Active games: {popularGames.filter((g) => g.is_active !== false).length} (the first 10 active
            games appear on the home page).
          </p>
          <DataTable
            columns={[
              {
                header: 'Thumbnail',
                accessor: 'thumbnail_url' as const,
                render: (value: string) => (
                  <img src={value} alt="" className="h-10 w-16 object-cover rounded" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                ),
              },
              { header: 'Game', accessor: 'game_name' as const },
              { header: 'Source', accessor: 'source' as const },
              {
                header: 'Active',
                accessor: 'is_active' as const,
                render: (value: boolean, row: settingsApi.PopularGame) => (
                  <input
                    type="checkbox"
                    checked={value !== false}
                    onChange={(e) =>
                      void persistPopularGames(
                        popularGames.map((g) =>
                          g.id === row.id ? { ...g, is_active: e.target.checked } : g
                        )
                      )
                    }
                  />
                ),
              },
              {
                header: 'Order',
                accessor: 'display_order' as const,
                render: (_v, row: settingsApi.PopularGame) => (
                  <div className="flex gap-2">
                    <button
                      className="text-xs px-2 py-1 border rounded"
                      onClick={() => {
                        const idx = popularGames.findIndex((x) => x.id === row.id);
                        if (idx <= 0) return;
                        const copy = [...popularGames];
                        [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                        void persistPopularGames(copy.map((x, i) => ({ ...x, display_order: i })));
                      }}
                    >
                      Up
                    </button>
                    <button
                      className="text-xs px-2 py-1 border rounded"
                      onClick={() => {
                        const idx = popularGames.findIndex((x) => x.id === row.id);
                        if (idx < 0 || idx >= popularGames.length - 1) return;
                        const copy = [...popularGames];
                        [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                        void persistPopularGames(copy.map((x, i) => ({ ...x, display_order: i })));
                      }}
                    >
                      Down
                    </button>
                  </div>
                ),
              },
              {
                header: 'Action',
                accessor: 'id' as const,
                render: (value: string) => (
                  <button
                    className="text-red-600"
                    onClick={() => void persistPopularGames(popularGames.filter((r) => r.id !== value))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ),
              },
            ]}
            data={popularGames}
          />
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Top Leagues (stored under the legacy top-bets settings key)        */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'top-bets' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            Saved to <code>POST /api/admin/settings/top-bets</code>. The user panel renders these
            leagues in its "Top Leagues" lists (sidebar and home Top Leagues tab). While this list
            is empty, the user panel shows its built-in default Top Leagues.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select
              value={newLeague}
              onChange={(e) => {
                const v = e.target.value;
                setNewLeague(v);
                // Auto-fill the group with the country prefix of the
                // provider league name ("Netherlands - Eredivisie" → "Netherlands").
                setNewGroup(v.includes(' - ') ? v.split(' - ')[0].trim() : '');
              }}
              className="rounded-md border-gray-300"
            >
              <option value="">Select league…</option>
              {availableLeagues
                .filter((a) => !topBets.some((r) => r.league.toLowerCase() === a.league.toLowerCase()))
                .map((a) => (
                  <option key={a.league} value={a.league}>{a.league}</option>
                ))}
            </select>
            <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="League group" className="rounded-md border-gray-300" />
            <input value={newSport} onChange={(e) => setNewSport(e.target.value)} placeholder="Sport" className="rounded-md border-gray-300" />
            <button
              onClick={() => {
                if (!newLeague.trim()) return;
                void persistTopBets([
                  ...topBets,
                  {
                    id: String(Date.now()),
                    league: newLeague.trim(),
                    league_group: newGroup.trim(),
                    sport_type: newSport.trim() || 'Football',
                  },
                ]);
                setNewLeague('');
                setNewGroup('');
              }}
              className="inline-flex items-center justify-center px-4 py-2 rounded-md bg-blue-600 text-white"
            >
              <Plus className="h-4 w-4 mr-2" /> Add
            </button>
          </div>
          <DataTable
            columns={[
              { header: 'League', accessor: 'league' as const },
              {
                header: 'Group',
                accessor: 'league_group' as const,
                render: (_v, row: settingsApi.TopBetEntry) =>
                  String(row.league_group ?? row.leagueGroup ?? '—'),
              },
              {
                header: 'Sport',
                accessor: 'sport_type' as const,
                render: (_v, row: settingsApi.TopBetEntry) =>
                  String(row.sport_type ?? row.sportType ?? '—'),
              },
              {
                header: 'Action',
                accessor: 'id' as const,
                render: (value: string) => (
                  <button
                    className="text-red-600"
                    onClick={() => void persistTopBets(topBets.filter((r) => r.id !== value))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ),
              },
            ]}
            data={topBets}
          />
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Top Matches                                                       */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'top-matches' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            Saved to <code>POST /api/admin/settings/top-matches</code>. These appear as Featured
            Matches on the user panel home page.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <input value={newMatch} onChange={(e) => setNewMatch(e.target.value)} placeholder="Match (Team A vs Team B)" className="rounded-md border-gray-300" />
            <input value={newMatchLeague} onChange={(e) => setNewMatchLeague(e.target.value)} placeholder="League" className="rounded-md border-gray-300" />
            <input value={newMatchCountry} onChange={(e) => setNewMatchCountry(e.target.value)} placeholder="Country" className="rounded-md border-gray-300" />
            <input value={newMatchSchedule} onChange={(e) => setNewMatchSchedule(e.target.value)} placeholder="Schedule (ISO date)" className="rounded-md border-gray-300" />
            <button
              onClick={() => {
                if (!newMatch.trim()) return;
                void persistTopMatches([
                  ...topMatches,
                  {
                    id: String(Date.now()),
                    match: newMatch.trim(),
                    league: newMatchLeague.trim() || '—',
                    country: newMatchCountry.trim() || '—',
                    sport_type: 'Football',
                    schedule: newMatchSchedule.trim() || new Date().toISOString(),
                  },
                ]);
                setNewMatch('');
                setNewMatchLeague('');
                setNewMatchCountry('');
                setNewMatchSchedule('');
              }}
              className="inline-flex items-center justify-center px-4 py-2 rounded-md bg-blue-600 text-white"
            >
              <Plus className="h-4 w-4 mr-2" /> Add
            </button>
          </div>
          <DataTable
            columns={[
              {
                header: 'Match',
                accessor: 'match' as const,
                render: (_v, row: settingsApi.TopMatchEntry) =>
                  String(row.match ?? `${row.home_team ?? '?'} vs ${row.away_team ?? '?'}`),
              },
              { header: 'League', accessor: 'league' as const },
              { header: 'Country', accessor: 'country' as const },
              { header: 'Schedule', accessor: 'schedule' as const },
              {
                header: 'Action',
                accessor: 'id' as const,
                render: (value: string) => (
                  <button
                    className="text-red-600"
                    onClick={() => void persistTopMatches(topMatches.filter((r) => r.id !== value))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ),
              },
            ]}
            data={topMatches}
          />
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Announcement Popup                                                 */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'announcement' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-gray-800">Announcement Popup</h3>
            <p className="text-xs text-gray-500 mt-1">
              A pop-up shown on the user panel home page when someone opens the site. Use it to
              promote today&apos;s bonus, a jackpot or tournament, or an important notice. Turn it
              off and nothing is shown. Saved to <code>PUT /api/admin/settings/announcement</code>.
            </p>
          </div>

          <ToggleField
            label="Enable Announcement Popup"
            value={Boolean(announcement.enabled)}
            onChange={(v) => setAnnouncement((p) => ({ ...p, enabled: v }))}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field
              label="Title"
              value={announcement.title ?? ''}
              onChange={(v) => setAnnouncement((p) => ({ ...p, title: v }))}
              placeholder="e.g. Today's Daily Draw — 500,000 ETB"
            />
            <label className="text-sm space-y-1">
              <span className="text-gray-700">How often to show</span>
              <select
                value={announcement.frequency ?? 'session'}
                onChange={(e) =>
                  setAnnouncement((p) => ({
                    ...p,
                    frequency: e.target.value as settingsApi.AnnouncementConfig['frequency'],
                  }))
                }
                className="w-full rounded-md border-gray-300 text-sm"
              >
                <option value="always">Every visit</option>
                <option value="session">Once per browser session</option>
                <option value="daily">Once per day</option>
              </select>
            </label>
          </div>

          <label className="text-sm space-y-1 block">
            <span className="text-gray-700">Message</span>
            <textarea
              value={announcement.message ?? ''}
              onChange={(e) => setAnnouncement((p) => ({ ...p, message: e.target.value }))}
              rows={5}
              placeholder="Write the announcement text shown to users. Line breaks are preserved."
              className="w-full rounded-md border-gray-300 text-sm"
            />
          </label>

          <ImageUploadField
            label="Image (optional)"
            value={announcement.image_url ?? ''}
            onChange={(v) => setAnnouncement((p) => ({ ...p, image_url: v }))}
            placeholder="Upload a banner/image for the popup"
            recommendedWidth={800}
            recommendedHeight={400}
            maxFileSizeMb={2}
            supportedFormats="WEBP, JPG, PNG"
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field
              label="Button Text (optional)"
              value={announcement.button_text ?? ''}
              onChange={(v) => setAnnouncement((p) => ({ ...p, button_text: v }))}
              placeholder="e.g. Deposit Now"
            />
            <Field
              label="Button Link (optional)"
              value={announcement.button_url ?? ''}
              onChange={(v) => setAnnouncement((p) => ({ ...p, button_url: v }))}
              placeholder="e.g. /deposit or https://..."
            />
          </div>
          <p className="text-xs text-gray-500">
            Leave both button fields empty to hide the button. If a link is set, clicking the button
            opens it; otherwise the button just closes the popup.
          </p>

          <div className="flex justify-end">
            <button
              onClick={(e) => void saveAnnouncement(e as unknown as React.FormEvent)}
              disabled={saving}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
            >
              <Save className="h-4 w-4 mr-2" />
              {saving ? 'Saving...' : 'Save Announcement Popup'}
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Top Bonus Bar — slim auto-rotating promo strip above the header   */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'top-bonus-bar' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-gray-800">Top Bonus Bar</h3>
            <p className="text-xs text-gray-500 mt-1">
              A slim strip shown above the header on the user panel that auto-rotates through the
              bonus items below. Turn it off and nothing shows. Saved to{' '}
              <code>PUT /api/admin/settings/top-bonus-bar</code>.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <ToggleField
              label="Enable Top Bonus Bar"
              value={Boolean(topBonusBar.enabled)}
              onChange={(v) => setTopBonusBar((p) => ({ ...p, enabled: v }))}
            />
            <Field
              type="number"
              label="Auto-switch interval (seconds)"
              value={String(topBonusBar.interval_seconds ?? 5)}
              onChange={(v) =>
                setTopBonusBar((p) => ({ ...p, interval_seconds: Number(v || 5) }))
              }
              placeholder="5"
            />
          </div>
          <div className="flex justify-end">
            <button
              onClick={() => void persistTopBonusBar(topBonusBar)}
              disabled={saving}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
            >
              <Save className="h-4 w-4 mr-2" />
              {saving ? 'Saving...' : 'Save On/Off & Interval'}
            </button>
          </div>

          {/* Add a new item */}
          <div className="border-t pt-4 space-y-3">
            <h4 className="text-sm font-semibold text-gray-700">Add a bonus item</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field
                label="Title"
                value={newBonusTitle}
                onChange={setNewBonusTitle}
                placeholder="e.g. Up to 100% Multibet Bonus"
              />
              <Field
                label="Subtitle (optional)"
                value={newBonusSubtitle}
                onChange={setNewBonusSubtitle}
                placeholder="e.g. Multi-bet boost · See all bonuses"
              />
            </div>
            <ImageUploadField
              label="Banner image (optional)"
              value={newBonusImage}
              onChange={setNewBonusImage}
              placeholder="Upload a wide banner that fills the whole strip"
              recommendedWidth={1200}
              recommendedHeight={120}
              maxFileSizeMb={3}
              supportedFormats="WEBP, PNG, JPG, SVG"
              compressMaxWidth={1200}
              compressQuality={0.85}
            />
            <Field
              label="Link / CTA URL (optional)"
              value={newBonusCta}
              onChange={setNewBonusCta}
              placeholder="e.g. /promotions"
            />
            <button
              onClick={() => {
                if (!newBonusTitle.trim()) {
                  toast('A title is required.', 'error');
                  return;
                }
                void persistTopBonusBar({
                  ...topBonusBar,
                  items: [
                    ...(topBonusBar.items ?? []),
                    {
                      id: `tbb-${Date.now()}`,
                      title: newBonusTitle.trim(),
                      subtitle: newBonusSubtitle.trim() || undefined,
                      image_url: newBonusImage.trim() || undefined,
                      cta_url: newBonusCta.trim() || undefined,
                      is_active: true,
                      display_order: (topBonusBar.items ?? []).length,
                    },
                  ],
                });
                setNewBonusTitle('');
                setNewBonusSubtitle('');
                setNewBonusImage('');
                setNewBonusCta('');
              }}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white"
            >
              <Plus className="h-4 w-4 mr-2" /> Add Item
            </button>
          </div>

          {/* Existing items — reorder / toggle / remove */}
          <div className="border-t pt-4 space-y-2">
            <h4 className="text-sm font-semibold text-gray-700">
              Items ({(topBonusBar.items ?? []).length}) — they rotate in this order
            </h4>
            {(topBonusBar.items ?? []).length === 0 ? (
              <p className="text-xs text-gray-500">No items yet. Add one above.</p>
            ) : (
              <div className="divide-y rounded-md border">
                {(topBonusBar.items ?? []).map((item, index) => {
                  const items = topBonusBar.items ?? [];
                  const move = (to: number) => {
                    if (to < 0 || to >= items.length) return;
                    const next = items.slice();
                    const [m] = next.splice(index, 1);
                    next.splice(to, 0, m);
                    void persistTopBonusBar({ ...topBonusBar, items: next });
                  };
                  return (
                    <div key={item.id ?? index} className="flex items-center gap-3 p-3">
                      <div className="flex flex-col">
                        <button
                          onClick={() => move(index - 1)}
                          disabled={index === 0 || saving}
                          className="text-gray-500 disabled:text-gray-300 hover:text-gray-800"
                          title="Move up"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => move(index + 1)}
                          disabled={index === items.length - 1 || saving}
                          className="text-gray-500 disabled:text-gray-300 hover:text-gray-800"
                          title="Move down"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                      </div>
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt=""
                          className="h-9 w-14 object-contain rounded bg-gray-100 shrink-0"
                        />
                      ) : (
                        <div className="h-9 w-14 rounded bg-gray-100 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-gray-800 truncate">
                          {item.title}
                        </div>
                        {item.subtitle && (
                          <div className="text-xs text-gray-500 truncate">{item.subtitle}</div>
                        )}
                        {item.cta_url && (
                          <div className="text-[11px] text-blue-600 truncate">{item.cta_url}</div>
                        )}
                      </div>
                      <label className="flex items-center gap-1 text-xs text-gray-600 shrink-0">
                        <input
                          type="checkbox"
                          checked={item.is_active !== false}
                          onChange={(e) => {
                            const next = items.slice();
                            next[index] = { ...item, is_active: e.target.checked };
                            void persistTopBonusBar({ ...topBonusBar, items: next });
                          }}
                        />
                        Active
                      </label>
                      <button
                        onClick={() =>
                          void persistTopBonusBar({
                            ...topBonusBar,
                            items: items.filter((_, i) => i !== index),
                          })
                        }
                        className="text-red-600 shrink-0"
                        title="Remove"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Big Wins — scrolling winners ticker on the games page              */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'big-wins' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-gray-800">Big Wins</h3>
            <p className="text-xs text-gray-500 mt-1">
              A scrolling "recent winners" ticker on the user-panel games page. Winners move
              right-to-left continuously. Turn it off and nothing shows. Saved to{' '}
              <code>PUT /api/admin/settings/big-wins</code>.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <ToggleField
              label="Enable Big Wins"
              value={Boolean(bigWins.enabled)}
              onChange={(v) => setBigWins((p) => ({ ...p, enabled: v }))}
            />
            <Field
              type="number"
              label="Scroll speed (seconds for one full loop — higher is slower)"
              value={String(bigWins.speed_seconds ?? 40)}
              onChange={(v) => setBigWins((p) => ({ ...p, speed_seconds: Number(v || 40) }))}
              placeholder="40"
            />
          </div>
          <div className="flex justify-end">
            <button
              onClick={() => void persistBigWins(bigWins)}
              disabled={saving}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
            >
              <Save className="h-4 w-4 mr-2" />
              {saving ? 'Saving...' : 'Save On/Off & Speed'}
            </button>
          </div>

          {/* Add a new winner */}
          <div className="border-t pt-4 space-y-3">
            <h4 className="text-sm font-semibold text-gray-700">Add a winner</h4>
            <p className="text-xs text-gray-500">
              Enter the full phone number — it is shown masked on the games page
              (e.g. <code>251911223390</code> appears as <code>2519******90</code>).
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field
                label="Phone number"
                value={newWinPhone}
                onChange={setNewWinPhone}
                placeholder="e.g. 251911223390"
              />
              <Field
                label="Amount"
                value={newWinAmount}
                onChange={setNewWinAmount}
                placeholder="e.g. ETB 41,200.00"
              />
              <Field
                label="Game (optional)"
                value={newWinGame}
                onChange={setNewWinGame}
                placeholder="e.g. Lucky Keno"
              />
            </div>
            <button
              onClick={() => {
                if (!newWinPhone.trim() || !newWinAmount.trim()) {
                  toast('Phone number and amount are required.', 'error');
                  return;
                }
                void persistBigWins({
                  ...bigWins,
                  items: [
                    ...(bigWins.items ?? []),
                    {
                      id: `bw-${Date.now()}`,
                      phone: newWinPhone.trim(),
                      amount: newWinAmount.trim(),
                      game: newWinGame.trim() || undefined,
                      is_active: true,
                      display_order: (bigWins.items ?? []).length,
                    },
                  ],
                });
                setNewWinPhone('');
                setNewWinAmount('');
                setNewWinGame('');
              }}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white"
            >
              <Plus className="h-4 w-4 mr-2" /> Add Winner
            </button>
          </div>

          {/* Existing winners — reorder / toggle / remove */}
          <div className="border-t pt-4 space-y-2">
            <h4 className="text-sm font-semibold text-gray-700">
              Winners ({(bigWins.items ?? []).length}) — they scroll in this order
            </h4>
            {(bigWins.items ?? []).length === 0 ? (
              <p className="text-xs text-gray-500">
                No winners yet. Until you add some, the games page shows placeholder examples.
              </p>
            ) : (
              <div className="divide-y rounded-md border">
                {(bigWins.items ?? []).map((item, index) => {
                  const items = bigWins.items ?? [];
                  const move = (to: number) => {
                    if (to < 0 || to >= items.length) return;
                    const next = items.slice();
                    const [m] = next.splice(index, 1);
                    next.splice(to, 0, m);
                    void persistBigWins({ ...bigWins, items: next });
                  };
                  return (
                    <div key={item.id ?? index} className="flex items-center gap-3 p-3">
                      <div className="flex flex-col">
                        <button
                          onClick={() => move(index - 1)}
                          disabled={index === 0 || saving}
                          className="text-gray-500 disabled:text-gray-300 hover:text-gray-800"
                          title="Move up"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => move(index + 1)}
                          disabled={index === items.length - 1 || saving}
                          className="text-gray-500 disabled:text-gray-300 hover:text-gray-800"
                          title="Move down"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-gray-800 truncate">
                          {maskWinnerPhone(item.phone)}{' '}
                          <span className="font-normal text-gray-500">won</span>{' '}
                          <span className="text-amber-600 font-semibold">{item.amount}</span>
                        </div>
                        {item.game && (
                          <div className="text-xs text-gray-500 truncate">on {item.game}</div>
                        )}
                      </div>
                      <label className="flex items-center gap-1 text-xs text-gray-600 shrink-0">
                        <input
                          type="checkbox"
                          checked={item.is_active !== false}
                          onChange={(e) => {
                            const next = items.slice();
                            next[index] = { ...item, is_active: e.target.checked };
                            void persistBigWins({ ...bigWins, items: next });
                          }}
                        />
                        Active
                      </label>
                      <button
                        onClick={() =>
                          void persistBigWins({
                            ...bigWins,
                            items: items.filter((_, i) => i !== index),
                          })
                        }
                        className="text-red-600 shrink-0"
                        title="Remove"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Promotions                                                         */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'header-banner' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <h3 className="text-base font-semibold text-gray-800">Header & Banner Settings</h3>
          <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            <strong>Upload Guidance:</strong> use optimized images to keep loading fast and storage small.
            Recommended dimensions, max size, and formats are shown under each upload field.
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <ImageUploadField
              label="Header Logo"
              value={general.header_logo_url ?? general.logo_url ?? ''}
              onChange={(v) => setGeneral((p) => ({ ...p, header_logo_url: v }))}
              placeholder="Upload header logo"
              recommendedWidth={220}
              recommendedHeight={64}
              maxFileSizeMb={2}
              supportedFormats="PNG, SVG, WEBP, JPG"
            />
            <ImageUploadField
              label="Footer Logo"
              value={general.footer_logo_url ?? general.logo_url ?? ''}
              onChange={(v) => setGeneral((p) => ({ ...p, footer_logo_url: v }))}
              placeholder="Upload footer logo"
              recommendedWidth={220}
              recommendedHeight={64}
              maxFileSizeMb={2}
              supportedFormats="PNG, SVG, WEBP, JPG"
            />
            <Field
              type="number"
              label="Header Logo Width"
              value={String(general.logo_width ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, logo_width: Number(v || 0) }))}
            />
            <Field
              type="number"
              label="Header Logo Height"
              value={String(general.logo_height ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, logo_height: Number(v || 0) }))}
            />
            <Field
              type="number"
              label="Footer Logo Width"
              value={String(general.footer_logo_width ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, footer_logo_width: Number(v || 0) }))}
            />
            <Field
              type="number"
              label="Footer Logo Height"
              value={String(general.footer_logo_height ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, footer_logo_height: Number(v || 0) }))}
            />
          </div>
          <div className="border-t pt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <ImageUploadField
              label="Static Banner Image"
              value={general.static_banner_image_url ?? ''}
              onChange={(v) => setGeneral((p) => ({ ...p, static_banner_image_url: v }))}
              placeholder="Upload static fallback banner"
              recommendedWidth={1440}
              recommendedHeight={360}
              maxFileSizeMb={3}
              supportedFormats="WEBP, JPG, PNG"
            />
            <ImageUploadField
              label="Static Banner Mobile Image"
              value={general.static_banner_mobile_image_url ?? ''}
              onChange={(v) => setGeneral((p) => ({ ...p, static_banner_mobile_image_url: v }))}
              placeholder="Optional mobile static banner"
              recommendedWidth={900}
              recommendedHeight={360}
              maxFileSizeMb={3}
              supportedFormats="WEBP, JPG, PNG"
            />
            <Field
              label="Static Banner Title"
              value={general.static_banner_title ?? ''}
              onChange={(v) => setGeneral((p) => ({ ...p, static_banner_title: v }))}
            />
            <Field
              label="Static Banner Subtitle"
              value={general.static_banner_subtitle ?? ''}
              onChange={(v) => setGeneral((p) => ({ ...p, static_banner_subtitle: v }))}
            />
            <Field
              type="number"
              label="Static Banner Width"
              value={String(general.static_banner_width ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, static_banner_width: Number(v || 0) }))}
            />
            <Field
              type="number"
              label="Static Banner Height"
              value={String(general.static_banner_height ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, static_banner_height: Number(v || 0) }))}
            />
            <Field
              type="number"
              label="Slider Banner Width"
              value={String(general.slider_banner_width ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, slider_banner_width: Number(v || 0) }))}
            />
            <Field
              type="number"
              label="Slider Banner Height"
              value={String(general.slider_banner_height ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, slider_banner_height: Number(v || 0) }))}
            />
          </div>
          <div className="flex justify-end">
            <button
              onClick={(e) => void saveGeneral(e as unknown as React.FormEvent)}
              disabled={saving}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
            >
              <Save className="h-4 w-4 mr-2" />
              {saving ? 'Saving...' : 'Save Header & Banner Settings'}
            </button>
          </div>
          <p className="text-xs text-gray-500">
            Saved to <code>POST /api/admin/settings/promotions</code>. These banners feed the
            homepage banner slider and the promotions page on the user panel.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input value={newPromoTitle} onChange={(e) => setNewPromoTitle(e.target.value)} placeholder="Title (e.g. WIN UP TO 360,000)" className="rounded-md border-gray-300" />
            <input value={newPromoBonus} onChange={(e) => setNewPromoBonus(e.target.value)} placeholder="Bonus type (optional)" className="rounded-md border-gray-300" />
          </div>
          <ImageUploadField
            label="Banner Image"
            value={newPromoImage}
            onChange={setNewPromoImage}
            placeholder="Upload a local image or paste a URL"
            recommendedWidth={1440}
            recommendedHeight={360}
            maxFileSizeMb={3}
            supportedFormats="WEBP, JPG, PNG"
            compressMaxWidth={1440}
            compressQuality={0.85}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input value={newPromoCta} onChange={(e) => setNewPromoCta(e.target.value)} placeholder="CTA URL (optional, e.g. /games)" className="rounded-md border-gray-300" />
            <div className="grid grid-cols-2 gap-2">
              <input value={newPromoWidth} onChange={(e) => setNewPromoWidth(e.target.value)} placeholder="Width" className="rounded-md border-gray-300" />
              <input value={newPromoHeight} onChange={(e) => setNewPromoHeight(e.target.value)} placeholder="Height" className="rounded-md border-gray-300" />
            </div>
          </div>
          <label className="block">
            <span className="text-xs text-gray-600">Description (optional)</span>
            <textarea
              rows={2}
              value={newPromoDesc}
              onChange={(e) => setNewPromoDesc(e.target.value)}
              className="w-full rounded-md border-gray-300"
              placeholder="Short description shown below the banner title"
            />
          </label>
          <button
            onClick={() => {
              if (!newPromoTitle.trim() || !newPromoImage.trim()) return;
              void persistPromotions([
                ...promotions,
                {
                  id: String(Date.now()),
                  title: newPromoTitle.trim(),
                  image_url: newPromoImage.trim(),
                  bonus_type: newPromoBonus.trim() || undefined,
                  description: newPromoDesc.trim() || undefined,
                  cta_url: newPromoCta.trim() || undefined,
                  image_width: Number(newPromoWidth || 0) || undefined,
                  image_height: Number(newPromoHeight || 0) || undefined,
                  is_active: true,
                  display_order: promotions.length,
                },
              ]);
              setNewPromoTitle('');
              setNewPromoBonus('');
              setNewPromoImage('');
              setNewPromoDesc('');
              setNewPromoCta('');
              setNewPromoWidth('');
              setNewPromoHeight('');
            }}
            className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white"
          >
            <Plus className="h-4 w-4 mr-2" /> Add Banner
          </button>
          <DataTable
            columns={[
              { header: 'Title', accessor: 'title' as const },
              { header: 'Bonus type', accessor: 'bonus_type' as const },
              {
                header: 'Image',
                accessor: 'image_url' as const,
                render: (value: string) => (
                  <a href={value} target="_blank" rel="noreferrer" className="text-blue-600 underline truncate inline-block max-w-[300px]">
                    {value}
                  </a>
                ),
              },
              { header: 'Description', accessor: 'description' as const },
              {
                header: 'Action',
                accessor: 'id' as const,
                render: (value: string) => (
                  <button
                    className="text-red-600"
                    onClick={() => void persistPromotions(promotions.filter((r) => r.id !== value))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ),
              },
            ]}
            data={promotions}
          />
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* SMS Config (inside General Config)                                 */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'sms' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            These toggles drive the per-event filter in{' '}
            <code>backend/notifications.service.ts</code>. When an event is OFF, the backend
            silently skips that SMS even if a phone number is present and the provider is wired.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {SMS_EVENT_OPTIONS.map((opt) => (
              <label key={opt.code} className="flex items-center justify-between border rounded-md p-3">
                <div>
                  <div className="text-sm font-medium text-gray-800">{opt.label}</div>
                  <div className="text-xs text-gray-500 font-mono">{opt.code}</div>
                </div>
                <input
                  type="checkbox"
                  checked={enabledSms.has(opt.code)}
                  onChange={() => toggleSmsEvent(opt.code)}
                />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field
              type="number"
              label="Max Win Limit for SMS (ETB) — only notify if win >="
              value={String(general.sms_max_win_limit ?? 0)}
              onChange={(v) => setGeneral((p) => ({ ...p, sms_max_win_limit: Number(v || 0) }))}
              placeholder="0 = always notify"
            />
          </div>
          <div className="flex justify-end">
            <button
              onClick={(e) => void saveGeneral(e as unknown as React.FormEvent)}
              disabled={saving}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
            >
              <Save className="h-4 w-4 mr-2" />
              {saving ? 'Saving...' : 'Save SMS Config'}
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Cashier Config                                                     */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'cashier' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            Enforced inside the cashier service when sales agents cancel tickets or request
            withdrawals.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field
              type="number"
              label="Max Daily Cancel Volume (ETB)"
              value={String(general.cashier_max_daily_cancel_volume ?? 0)}
              onChange={(v) =>
                setGeneral((p) => ({
                  ...p,
                  cashier_max_daily_cancel_volume: Number(v || 0),
                }))
              }
            />
            <Field
              type="number"
              label="Max Stake Cancel (ETB)"
              value={String(general.cashier_max_stake_cancel ?? 0)}
              onChange={(v) =>
                setGeneral((p) => ({
                  ...p,
                  cashier_max_stake_cancel: Number(v || 0),
                }))
              }
            />
            <Field
              type="number"
              label="Cancel Window (minutes)"
              value={String(general.cashier_cancel_window_minutes ?? 5)}
              onChange={(v) =>
                setGeneral((p) => ({
                  ...p,
                  cashier_cancel_window_minutes: Number(v || 0),
                }))
              }
            />
            <Field
              type="number"
              label="Max Daily Cancel Count"
              value={String(general.cashier_max_daily_cancel_count ?? 0)}
              onChange={(v) =>
                setGeneral((p) => ({
                  ...p,
                  cashier_max_daily_cancel_count: Number(v || 0),
                }))
              }
            />
            <ToggleField
              label="Enable Withdraw Request"
              value={Boolean(general.cashier_enable_withdraw_request)}
              onChange={(v) =>
                setGeneral((p) => ({ ...p, cashier_enable_withdraw_request: v }))
              }
            />
            <ToggleField
              label="Enable Duplicate Slip"
              value={Boolean(general.cashier_enable_duplicate_slip)}
              onChange={(v) =>
                setGeneral((p) => ({ ...p, cashier_enable_duplicate_slip: v }))
              }
            />
            <Field
              type="number"
              label="Max Duplicate Copies (0 = unlimited)"
              value={String(general.cashier_max_duplicate_copies ?? 3)}
              onChange={(v) =>
                setGeneral((p) => ({
                  ...p,
                  cashier_max_duplicate_copies: Number(v || 0),
                }))
              }
            />
          </div>
          <div className="flex justify-end">
            <button
              onClick={(e) => void saveGeneral(e as unknown as React.FormEvent)}
              disabled={saving}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
            >
              <Save className="h-4 w-4 mr-2" />
              {saving ? 'Saving...' : 'Save Cashier Config'}
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Operation Hours                                                    */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'hours' && (
        <div className="bg-white rounded-lg shadow p-6 space-y-4">
          <p className="text-xs text-gray-500">
            Bet placement is blocked outside these hours when{' '}
            <em>Enforce on bet placement</em> is on. The user panel reads{' '}
            <code>GET /api/public/operation-hours</code> to show the open/closed badge.
          </p>
          <div className="flex items-center gap-3">
            <ToggleField
              label="Enforce on bet placement"
              value={Boolean(general.operation_hours_enforce_bets)}
              onChange={(v) => setGeneral((p) => ({ ...p, operation_hours_enforce_bets: v }))}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500">
                  <th className="py-2 pr-4">Day</th>
                  <th className="py-2 pr-4">Open</th>
                  <th className="py-2 pr-4">Close</th>
                  <th className="py-2 pr-4">Closed all day</th>
                </tr>
              </thead>
              <tbody>
                {DAYS.map(({ key, label }) => {
                  const day = general.operation_hours?.[key];
                  return (
                    <tr key={key} className="border-t">
                      <td className="py-2 pr-4">{label}</td>
                      <td className="py-2 pr-4">
                        <input
                          type="time"
                          value={day?.open ?? '09:00'}
                          onChange={(e) => updateDayHours(key, { open: e.target.value })}
                          className="rounded-md border-gray-300"
                        />
                      </td>
                      <td className="py-2 pr-4">
                        <input
                          type="time"
                          value={day?.close ?? '23:00'}
                          onChange={(e) => updateDayHours(key, { close: e.target.value })}
                          className="rounded-md border-gray-300"
                        />
                      </td>
                      <td className="py-2 pr-4">
                        <input
                          type="checkbox"
                          checked={Boolean(day?.closed)}
                          onChange={(e) => updateDayHours(key, { closed: e.target.checked })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end">
            <button
              onClick={(e) => void saveGeneral(e as unknown as React.FormEvent)}
              disabled={saving}
              className="inline-flex items-center px-4 py-2 rounded-md bg-blue-600 text-white disabled:bg-gray-300"
            >
              <Save className="h-4 w-4 mr-2" />
              {saving ? 'Saving...' : 'Save Operation Hours'}
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */
        /* Payment Methods (read-only legacy)                                 */
        /* ------------------------------------------------------------------ */}
      {activeTab === 'payment' && (
        <div className="bg-white rounded-lg shadow p-6">
          <DataTable
            columns={[
              { header: 'Method', accessor: 'name' as const },
              { header: 'Channels', accessor: 'channels' as const },
              { header: 'Currencies', accessor: 'currencies' as const },
              { header: 'Status', accessor: 'status' as const },
            ]}
            data={methodRows}
          />
          {loading && <div className="text-sm text-gray-500 mt-4">Loading payment methods…</div>}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small UI helpers — kept inline so no extra files are introduced.           */
/* -------------------------------------------------------------------------- */

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="text-sm space-y-1">
      <span className="text-gray-700">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-md border-gray-300"
      />
    </label>
  );
}

/**
 * FooterLinkEditor — inline CRUD for a single group of footer links
 * (company_links / legal_links / sports_links).
 */
function FooterLinkEditor({
  label,
  items,
  onChange,
}: {
  label: string;
  items: settingsApi.FooterLinkItem[];
  onChange: (items: settingsApi.FooterLinkItem[]) => void;
}) {
  const [newName, setNewName] = useState('');
  const [newHref, setNewHref] = useState('');

  const add = () => {
    if (!newName.trim() || !newHref.trim()) return;
    onChange([...items, { name: newName.trim(), href: newHref.trim() }]);
    setNewName('');
    setNewHref('');
  };

  return (
    <div className="text-sm space-y-2">
      <span className="font-medium text-gray-700">{label}</span>
      <div className="space-y-1 max-h-48 overflow-y-auto border rounded-md p-2">
        {items.length === 0 && (
          <p className="text-xs text-gray-400 italic">No links — using site defaults.</p>
        )}
        {items.map((link, idx) => (
          <div key={idx} className="flex items-center gap-2 text-xs">
            <span className="flex-1 font-medium truncate">{link.name}</span>
            <span className="text-gray-500 truncate max-w-[200px]">{link.href}</span>
            <button
              type="button"
              className="text-red-500 hover:text-red-700"
              onClick={() => onChange(items.filter((_, i) => i !== idx))}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
      <div className="space-y-1.5">
        <div className="flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Link name (e.g. About Us)"
            className="flex-1 min-w-0 rounded-md border border-gray-300 bg-white px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <input
            type="text"
            value={newHref}
            onChange={(e) => setNewHref(e.target.value)}
            placeholder="/page or https://..."
            className="flex-1 min-w-0 rounded-md border border-gray-300 bg-white px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          />
        </div>
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
        >
          <Plus className="h-3 w-3" /> Add Link
        </button>
      </div>
    </div>
  );
}

/**
 * ImageUploadField — text input + "Upload" button that converts a locally
 * chosen file to a base64 data URL and stores it in the bound value.
 * Accepts any URL string too (paste a https:// URL directly).
 * Shows a small live preview when a value is present.
 */
/** Load a data/URL string into an HTMLImageElement. */
function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Read a File into a base64 data URL. */
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const r = ev.target?.result;
      if (typeof r === 'string') resolve(r);
      else reject(new Error('read_failed'));
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * Downscale/re-compress a raster data-URL image so its base64 payload stays
 * small. Large base64 banners can push a settings PUT past a reverse-proxy
 * body limit (e.g. nginx `client_max_body_size`), which surfaces in the admin
 * as "Save failed: Failed to fetch". Returns the input unchanged for non-data
 * URLs (external links), SVGs (keep vectors), or on any failure.
 */
async function downscaleDataUrl(
  src: string,
  maxWidth: number,
  quality = 0.82,
): Promise<string> {
  try {
    if (!src || !src.startsWith('data:image/')) return src;
    if (src.startsWith('data:image/svg')) return src; // don't rasterize vectors
    const img = await loadImageEl(src);
    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return src;
    ctx.drawImage(img, 0, 0, w, h);
    let out = canvas.toDataURL('image/webp', quality);
    if (!out.startsWith('data:image/webp')) {
      out = canvas.toDataURL('image/jpeg', quality); // fallback for older browsers
    }
    // Only keep the re-encoded version if it is actually smaller.
    return out.length < src.length ? out : src;
  } catch {
    return src;
  }
}

function ImageUploadField({
  label,
  value,
  onChange,
  placeholder,
  recommendedWidth,
  recommendedHeight,
  maxFileSizeMb,
  supportedFormats,
  compressMaxWidth,
  compressQuality,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  recommendedWidth?: number;
  recommendedHeight?: number;
  maxFileSizeMb?: number;
  supportedFormats?: string;
  /** When set, raster uploads are downscaled to this width and re-compressed. */
  compressMaxWidth?: number;
  compressQuality?: number;
}) {
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    if (maxFileSizeMb && file.size > maxFileSizeMb * 1024 * 1024) {
      toast(`"${label}" file is too large. Max size is ${maxFileSizeMb} MB.`, 'error');
      input.value = '';
      return;
    }
    try {
      let dataUrl = await fileToDataUrl(file);
      // Compress raster images (skip SVG to preserve the vector) to keep the
      // saved payload small so multiple images save reliably.
      if (compressMaxWidth && !file.type.includes('svg')) {
        dataUrl = await downscaleDataUrl(dataUrl, compressMaxWidth, compressQuality);
      }
      onChange(dataUrl);
    } catch {
      toast(`Could not read "${label}". Please try a different file.`, 'error');
    }
    // Reset so selecting the same file again still fires onChange
    input.value = '';
  };

  return (
    <div className="text-sm space-y-1">
      <span className="text-gray-700 block">{label}</span>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={value.startsWith('data:') ? '(uploaded image)' : value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder ?? 'https://... or click Upload to pick a file'}
          className="flex-1 min-w-0 rounded-md border-gray-300"
          readOnly={value.startsWith('data:')}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-gray-50 hover:bg-gray-100 text-xs font-medium text-gray-700"
        >
          <Upload className="h-3.5 w-3.5" /> Upload
        </button>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="shrink-0 text-xs text-red-500 hover:text-red-700"
            title="Remove image"
          >
            ✕
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFile}
      />
      {value && (
        <img
          src={value}
          alt="Preview"
          className="mt-1 h-14 w-auto max-w-[200px] rounded border object-contain bg-gray-50"
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
      )}
      {(recommendedWidth || recommendedHeight || maxFileSizeMb || supportedFormats) && (
        <p className="text-[11px] text-gray-500">
          Recommended: {recommendedWidth ?? '-'}x{recommendedHeight ?? '-'} px • Max size: {maxFileSizeMb ?? '-'} MB • Formats: {supportedFormats ?? 'JPG, PNG, WEBP'}
        </p>
      )}
    </div>
  );
}

function ToggleField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="text-sm flex items-center justify-between gap-3 border rounded-md p-3">
      <span className="text-gray-700">{label}</span>
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

function SectionHeader({ title }: { title: string }) {
  return (
    <div className="md:col-span-2 pt-3 mt-2 border-t text-sm font-semibold text-gray-700">
      {title}
    </div>
  );
}
