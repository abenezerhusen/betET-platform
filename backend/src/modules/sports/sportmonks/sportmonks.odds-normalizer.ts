/**
 * Map SportMonks pre-match ODDS rows → our EXISTING NormalizedMarket shapes
 * (the same shapes the odds_api normalizer emits), so the board + grader + bet
 * flow work with zero downstream changes.
 *
 * Grounded in the REAL payload (probed Dec 2026, bet365 feed). Each odds row:
 *   { market_id, market_description, label, value, total, handicap,
 *     original_label, bookmaker_id, name, ... }
 *
 * Only markets our grader can settle from the final score are emitted (1x2,
 * double_chance, dnb, btts, over/under, asian handicap, team totals) — and only
 * on CLEAN lines (whole/half), matching the odds_api normalizer's safety rule.
 */

import type { NormalizedMarket, NormalizedSelection } from '../providers/odds-api.types';
import { classifyDoubleChance } from '../providers/odds-api.normalizer';

export interface SmOddRow {
  market_id?: number;
  market_description?: string;
  label?: string;
  value?: string | number;
  total?: string | number | null;
  handicap?: string | number | null;
  original_label?: string | null;
  bookmaker_id?: number;
  name?: string | null;
}

/** SportMonks market_id → our handling. */
const MARKET = {
  FULL_TIME_RESULT: 1,
  DOUBLE_CHANCE: 2,
  ASIAN_HANDICAP: 6,
  DRAW_NO_BET: 10,
  BOTH_TEAMS_TO_SCORE: 14,
  GOALS_OVER_UNDER: 80,
  ALT_TOTAL_GOALS: 81,
  TEAM_TOTAL_GOALS: 86,
  ALT_ASIAN_HANDICAP: 104,
} as const;

const toNum = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : null;
};
const validOdds = (v: unknown): number | null => {
  const n = toNum(v);
  return n !== null && n > 1 ? n : null;
};
/** Whole or half lines only (…-1, -0.5, 0, 0.5, 1…). Quarter lines skipped. */
const isCleanLine = (line: number): boolean => Number.isInteger(line * 2);
const signed = (line: number): string => (line > 0 ? `+${line}` : `${line}`);
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().trim();

/**
 * Pick the preferred bookmaker's rows. Default order prefers bet365 (richest
 * board in the feed), then a few sharp books, else whichever book has the most
 * rows so we always get a usable board.
 */
function selectBookmaker(rows: SmOddRow[]): SmOddRow[] {
  const PREF = [2, 20, 16, 29, 12, 9]; // bet365, pinnacle, ... (SportMonks ids)
  const byBook = new Map<number, SmOddRow[]>();
  for (const r of rows) {
    const b = r.bookmaker_id ?? -1;
    (byBook.get(b) ?? byBook.set(b, []).get(b)!).push(r);
  }
  for (const id of PREF) {
    const got = byBook.get(id);
    if (got && got.length > 0) return got;
  }
  let best: SmOddRow[] = [];
  for (const arr of byBook.values()) if (arr.length > best.length) best = arr;
  return best;
}

/**
 * Normalize one fixture's odds rows into gradable NormalizedMarkets.
 * `homeName`/`awayName` resolve team-named labels (double chance).
 */
export function normalizeSportmonksOdds(
  allRows: SmOddRow[],
  homeName: string,
  awayName: string
): NormalizedMarket[] {
  const rows = selectBookmaker(allRows);
  const out: NormalizedMarket[] = [];
  const seen = new Set<string>();
  const add = (m: NormalizedMarket) => {
    if (m.selections.length < 2 || seen.has(m.marketType)) return;
    seen.add(m.marketType);
    out.push(m);
  };
  const byMarket = (id: number) => rows.filter((r) => r.market_id === id);

  /* ---- Full Time Result → 1x2 ------------------------------------------- */
  {
    const m = byMarket(MARKET.FULL_TIME_RESULT);
    const pick = (l: string) => validOdds(m.find((r) => norm(r.label) === l)?.value);
    const home = pick('home');
    const draw = pick('draw');
    const away = pick('away');
    if (home !== null && away !== null) {
      const sel: NormalizedSelection[] = [{ label: 'Home', oddsDecimal: home }];
      if (draw !== null) sel.push({ label: 'Draw', oddsDecimal: draw });
      sel.push({ label: 'Away', oddsDecimal: away });
      add({ marketType: '1x2', label: 'Full Time Result', selections: sel });
    }
  }

  /* ---- Double Chance ----------------------------------------------------- */
  {
    const picks = new Map<string, number>();
    for (const r of byMarket(MARKET.DOUBLE_CHANCE)) {
      const price = validOdds(r.value);
      if (price === null) continue;
      const label = classifyDoubleChance(r.label ?? '', norm(homeName), norm(awayName));
      if (label && !picks.has(label)) picks.set(label, price);
    }
    const order = ['Home or Draw', 'Home or Away', 'Draw or Away'];
    const selections = order
      .filter((l) => picks.has(l))
      .map((l) => ({ label: l, oddsDecimal: picks.get(l)! }));
    if (selections.length >= 2) add({ marketType: 'double_chance', label: 'Double Chance', selections });
  }

  /* ---- Draw No Bet (labels 1/2) ----------------------------------------- */
  {
    const m = byMarket(MARKET.DRAW_NO_BET);
    const home = validOdds(m.find((r) => norm(r.label) === '1')?.value);
    const away = validOdds(m.find((r) => norm(r.label) === '2')?.value);
    if (home !== null && away !== null) {
      add({
        marketType: 'dnb',
        label: 'Draw No Bet',
        selections: [
          { label: 'Home', oddsDecimal: home },
          { label: 'Away', oddsDecimal: away },
        ],
      });
    }
  }

  /* ---- Both Teams To Score ---------------------------------------------- */
  {
    const m = byMarket(MARKET.BOTH_TEAMS_TO_SCORE);
    const yes = validOdds(m.find((r) => norm(r.label) === 'yes')?.value);
    const no = validOdds(m.find((r) => norm(r.label) === 'no')?.value);
    if (yes !== null && no !== null) {
      add({
        marketType: 'btts',
        label: 'Both Teams to Score',
        selections: [
          { label: 'Yes', oddsDecimal: yes },
          { label: 'No', oddsDecimal: no },
        ],
      });
    }
  }

  /* ---- Goals Over/Under (+ alternatives) → clean lines ------------------- */
  {
    const byLine = new Map<number, { over?: number; under?: number }>();
    for (const r of [...byMarket(MARKET.GOALS_OVER_UNDER), ...byMarket(MARKET.ALT_TOTAL_GOALS)]) {
      const line = toNum(r.total);
      const price = validOdds(r.value);
      if (line === null || price === null || line <= 0 || !isCleanLine(line)) continue;
      const e = byLine.get(line) ?? {};
      const l = norm(r.label);
      if (l === 'over') e.over = price;
      else if (l === 'under') e.under = price;
      byLine.set(line, e);
    }
    for (const [line, p] of byLine) {
      if (p.over === undefined || p.under === undefined) continue;
      const is25 = line === 2.5;
      add({
        marketType: is25 ? 'over_under_2_5' : `ou:${line}`,
        label: `Over/Under ${line}`,
        selections: [
          { label: is25 ? 'Over' : `Over ${line}`, oddsDecimal: p.over },
          { label: is25 ? 'Under' : `Under ${line}`, oddsDecimal: p.under },
        ],
      });
    }
  }

  /* ---- Asian Handicap (+ alternatives), labels 1/2, clean lines --------- */
  {
    // Group by HOME line. Label "1" → home line = handicap; "2" → home line = -handicap.
    const byLine = new Map<number, { home?: number; away?: number }>();
    for (const r of [...byMarket(MARKET.ASIAN_HANDICAP), ...byMarket(MARKET.ALT_ASIAN_HANDICAP)]) {
      const h = toNum(r.handicap);
      const price = validOdds(r.value);
      if (h === null || price === null) continue;
      const l = norm(r.label);
      if (l === '1') {
        if (!isCleanLine(h)) continue;
        const e = byLine.get(h) ?? {};
        e.home = price;
        byLine.set(h, e);
      } else if (l === '2') {
        const homeLine = -h;
        if (!isCleanLine(homeLine)) continue;
        const e = byLine.get(homeLine) ?? {};
        e.away = price;
        byLine.set(homeLine, e);
      }
    }
    for (const [line, p] of byLine) {
      if (p.home === undefined || p.away === undefined) continue;
      add({
        marketType: `ah:${line}`,
        label: `Asian Handicap ${signed(line)}`,
        selections: [
          { label: `Home ${signed(line)}`, oddsDecimal: p.home },
          { label: `Away ${signed(-line)}`, oddsDecimal: p.away },
        ],
      });
    }
  }

  /* ---- Team Total Goals (labels 1/2, total text "Over 1.5") ------------- */
  {
    const homeByLine = new Map<number, { over?: number; under?: number }>();
    const awayByLine = new Map<number, { over?: number; under?: number }>();
    for (const r of byMarket(MARKET.TEAM_TOTAL_GOALS)) {
      const price = validOdds(r.value);
      if (price === null) continue;
      const t = norm(String(r.total ?? '')); // e.g. "over 1.5" | "under 0.5"
      const mm = /(over|under)\s+([0-9.]+)/.exec(t);
      if (!mm) continue;
      const side = mm[1];
      const line = toNum(mm[2]);
      if (line === null || line <= 0 || !isCleanLine(line)) continue;
      const map = norm(r.label) === '1' ? homeByLine : norm(r.label) === '2' ? awayByLine : null;
      if (!map) continue;
      const e = map.get(line) ?? {};
      if (side === 'over') e.over = price;
      else e.under = price;
      map.set(line, e);
    }
    const emit = (map: Map<number, { over?: number; under?: number }>, fam: 'tt_home' | 'tt_away', who: string) => {
      for (const [line, p] of map) {
        if (p.over === undefined || p.under === undefined) continue;
        add({
          marketType: `${fam}:${line}`,
          label: `${who} Total ${line}`,
          selections: [
            { label: `Over ${line}`, oddsDecimal: p.over },
            { label: `Under ${line}`, oddsDecimal: p.under },
          ],
        });
      }
    };
    emit(homeByLine, 'tt_home', 'Home');
    emit(awayByLine, 'tt_away', 'Away');
  }

  return out;
}
