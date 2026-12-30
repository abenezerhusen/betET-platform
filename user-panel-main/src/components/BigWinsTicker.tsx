"use client";

/**
 * BigWinsTicker — a slim "recent winners" strip on the games page with a fixed
 * "BIG WINS" label on the left and a seamless right-to-left marquee of winners
 * on the right. Fully admin-managed via the `general.big_wins` setting
 * (Admin → Settings → General → Big Wins): enable/disable, scroll speed and the
 * ordered winner entries. Until the admin configures real entries it falls back
 * to the mock winners below so the strip always has something to show.
 */

import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { publicConfigApi } from "@/lib/api";
import type { BigWinItem } from "@/lib/api/publicConfig";

// Placeholder winners shown until the admin configures the Big Wins list.
// Phones are stored raw and masked for display (see maskPhone).
const MOCK_WINNERS: BigWinItem[] = [
  { phone: "251911223390", amount: "ETB 41,200.00", game: "Lucky Keno" },
  { phone: "251912556621", amount: "ETB 12,500.00", game: "Aviator" },
  { phone: "251913778812", amount: "ETB 8,750.00", game: "Hit Slot" },
  { phone: "251914009945", amount: "ETB 22,000.00", game: "JetX" },
  { phone: "251915334477", amount: "ETB 5,300.00", game: "Crash X" },
  { phone: "251916220088", amount: "ETB 63,400.00", game: "Chicken Road 2" },
  { phone: "251917665534", amount: "ETB 3,900.00", game: "Bingo Star" },
  { phone: "251918112276", amount: "ETB 17,800.00", game: "Hot to Burn" },
  { phone: "251919447760", amount: "ETB 9,150.00", game: "Fast Keno" },
  { phone: "251910889923", amount: "ETB 28,600.00", game: "2021 Hit Slot" },
];

/**
 * Mask a winner phone for display, e.g. "251911223390" -> "2519******90".
 * Keeps the first 4 and last 2 digits, masking the middle. Leaves an
 * already-masked or too-short value untouched.
 */
function maskPhone(raw: string): string {
  const s = (raw ?? "").trim();
  if (!s || s.includes("*")) return s;
  const digits = s.replace(/\D/g, "");
  if (digits.length <= 6) return s;
  return `${digits.slice(0, 4)}${"*".repeat(digits.length - 6)}${digits.slice(-2)}`;
}

export function BigWinsTicker({
  compact = false,
  className = "",
}: {
  /** Slim inline variant (e.g. in the home Games header): tighter padding,
   *  a self-contained rounded border instead of the full-width border-y. */
  compact?: boolean;
  className?: string;
} = {}) {
  const [items, setItems] = useState<BigWinItem[]>([]);
  const [enabled, setEnabled] = useState<boolean | null>(null); // null = not loaded yet
  const [speed, setSpeed] = useState(40);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      publicConfigApi
        .getBigWins()
        .then((cfg) => {
          if (cancelled) return;
          const active = (cfg?.items ?? [])
            .filter((it) => it && it.is_active !== false && it.phone && it.amount)
            .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
          setItems(active);
          setEnabled(cfg?.enabled === true);
          setSpeed(
            typeof cfg?.speed_seconds === "number" && cfg.speed_seconds >= 10
              ? cfg.speed_seconds
              : 40,
          );
        })
        .catch(() => {
          if (!cancelled) {
            setItems([]);
            setEnabled(false);
          }
        });
    };
    load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Avoid a flash before the config loads.
  if (enabled === null) return null;

  // Admin configured the list and explicitly turned it OFF → hide entirely.
  if (!enabled && items.length > 0) return null;

  // Use the configured winners when available, otherwise the mock placeholders.
  const winners = enabled && items.length > 0 ? items : MOCK_WINNERS;
  if (winners.length === 0) return null;

  // Duplicate the entries so the -50% marquee loop is seamless.
  const loop = [...winners, ...winners];

  return (
    <div
      className={`relative flex items-stretch overflow-hidden ${
        compact ? "rounded-md border h-7" : "border-y"
      } ${className}`}
      style={{
        background: "var(--mezzo-bg-secondary)",
        borderColor: "var(--mezzo-border)",
      }}
      aria-label="Big wins"
    >
      {/* Fixed label on the left — winners disappear behind it. */}
      <div
        className={`shrink-0 z-10 flex items-center border-r ${
          compact ? "gap-1 px-2" : "gap-1.5 px-3 py-2"
        }`}
        style={{
          background: "var(--mezzo-bg-tertiary)",
          borderColor: "var(--mezzo-border)",
        }}
      >
        <Trophy
          className={`${compact ? "w-3 h-3" : "w-4 h-4"} text-amber-400`}
          aria-hidden="true"
        />
        <span
          className={`${
            compact ? "text-[10px]" : "text-xs"
          } font-extrabold tracking-wide text-amber-300 whitespace-nowrap`}
        >
          BIG WINS
        </span>
      </div>

      {/* Scrolling winners. */}
      <div className="relative flex-1 overflow-hidden flex items-center">
        <div className="big-wins-track" style={{ animationDuration: `${speed}s` }}>
          {loop.map((w, i) => (
            <span
              key={`${w.id ?? w.phone}-${i}`}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap ${
                compact ? "px-3 text-[11px]" : "px-5 text-xs"
              }`}
            >
              <span className="font-semibold text-white/90">{maskPhone(w.phone)}</span>
              <span className="text-gray-400">won</span>
              <span className="font-bold text-amber-300">{w.amount}</span>
              {w.game && <span className="text-gray-400">on {w.game}</span>}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
