"use client";

/**
 * TopBonusBar — a slim, full-width promo strip shown ABOVE the header. It
 * auto-rotates through admin-managed items (bonus adverts) on a configurable
 * interval (default 5s). Fully driven by the `general.top_bonus_bar` setting
 * (Admin → Settings → General → Top Bonus Bar): when disabled or empty the
 * strip renders nothing, so it never affects the layout until turned on.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Gift, ChevronRight } from "lucide-react";
import { publicConfigApi } from "@/lib/api";
import type { TopBonusBarItem } from "@/lib/api/publicConfig";

// Where the strip (and its arrow) navigates when an item has no explicit CTA.
const DEFAULT_CTA = "/promotions";

export function TopBonusBar() {
  const [items, setItems] = useState<TopBonusBarItem[]>([]);
  const [intervalSec, setIntervalSec] = useState(5);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      publicConfigApi
        .getTopBonusBar()
        .then((cfg) => {
          if (cancelled) return;
          const active = (cfg?.enabled ? cfg.items ?? [] : [])
            .filter((it) => it && it.is_active !== false && (it.title || it.image_url))
            .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
          setItems(active);
          setIntervalSec(
            typeof cfg?.interval_seconds === "number" && cfg.interval_seconds >= 2
              ? cfg.interval_seconds
              : 5,
          );
        })
        .catch(() => {
          if (!cancelled) setItems([]);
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

  // Keep the active index in range when the item list changes.
  useEffect(() => {
    setIdx((i) => (items.length === 0 ? 0 : i % items.length));
  }, [items.length]);

  // Auto-advance every `intervalSec` seconds when there is more than one item.
  useEffect(() => {
    if (items.length <= 1) return;
    const ms = Math.max(2, intervalSec) * 1000;
    const id = setInterval(() => setIdx((i) => (i + 1) % items.length), ms);
    return () => clearInterval(id);
  }, [items.length, intervalSec]);

  const gradient = useMemo(
    () => "linear-gradient(90deg, #0a241b 0%, #0f3d2d 55%, #1a5c43 100%)",
    [],
  );

  if (items.length === 0) return null;

  return (
    <div
      className="relative w-full h-11 sm:h-12 overflow-hidden border-b"
      style={{ background: gradient, borderColor: "rgba(255,255,255,0.08)" }}
      aria-label="Bonus announcements"
    >
      {items.map((item, i) => {
        const active = i === idx;
        const href = item.cta_url || DEFAULT_CTA;
        const hasText = Boolean(item.title || item.subtitle);
        const cls = `absolute inset-0 transition-opacity duration-500 ${
          active ? "opacity-100" : "opacity-0 pointer-events-none"
        }`;
        return (
          <Link
            key={item.id ?? i}
            href={href}
            aria-label={item.title || "Promotions"}
            className={cls}
          >
            {/* Full-bleed banner image fills the entire strip. */}
            {item.image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={item.image_url}
                alt=""
                className="absolute inset-0 w-full h-full object-cover"
                aria-hidden="true"
              />
            )}
            {/* Left scrim so overlaid text stays readable on top of artwork. */}
            {item.image_url && hasText && (
              <div
                className="absolute inset-0 bg-gradient-to-r from-black/60 via-black/30 to-transparent"
                aria-hidden="true"
              />
            )}

            <div className="absolute inset-0 flex items-center gap-2 sm:gap-3 px-3 sm:px-4">
              {hasText && (
                <>
                  <Gift
                    className="w-5 h-5 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] sm:text-sm font-bold text-amber-300 truncate leading-tight">
                      {item.title}
                    </div>
                    {item.subtitle && (
                      <div className="text-[11px] sm:text-xs text-white/75 truncate leading-tight">
                        {item.subtitle}
                      </div>
                    )}
                  </div>
                </>
              )}
              {/* Spacer pushes the arrow to the right for image-only items. */}
              {!hasText && <span className="flex-1" aria-hidden="true" />}
              {/* Padded, always-tappable arrow (navigates with the link). */}
              <span className="shrink-0 -mr-1 flex items-center justify-center p-1.5 rounded-full">
                <ChevronRight
                  className="w-5 h-5 text-white drop-shadow"
                  aria-hidden="true"
                />
              </span>
            </div>
          </Link>
        );
      })}

      {/* Dot indicators (only with multiple items) */}
      {items.length > 1 && (
        <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex gap-1 z-10">
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIdx(i)}
              className="w-1.5 h-1.5 rounded-full transition-all"
              style={{ background: i === idx ? "#fbbf24" : "rgba(255,255,255,0.4)" }}
              aria-label={`Bonus ${i + 1}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
