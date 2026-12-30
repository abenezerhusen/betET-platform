"use client";

import { Send } from "lucide-react";

/**
 * Floating Telegram contact button.
 *
 * A small fixed circular button that opens the brand's Telegram channel in a
 * new tab so users can reach support / ask questions. Positioned bottom-RIGHT:
 *  - < xl: stacked ABOVE the existing floating bet-slip button (which lives at
 *    bottom-4 right-4) and clear of the mobile bottom nav.
 *  - xl+ : shifted left of the pinned bet-slip sidebar (w-80 = 20rem) so it
 *    never overlaps it.
 *
 * Purely additive — it does not alter any existing layout or behaviour.
 */
const TELEGRAM_URL = "https://t.me/bet_1birr";

export default function TelegramButton() {
  return (
    <a
      href={TELEGRAM_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with us on Telegram (@bet_1birr)"
      title="Chat with us on Telegram"
      className="fixed right-4 bottom-24 xl:right-[21rem] xl:bottom-6 z-40 w-12 h-12 sm:w-14 sm:h-14 rounded-full shadow-xl flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
      style={{ background: "#229ED9" }}
    >
      <Send className="w-6 h-6 sm:w-7 sm:h-7 text-white -ml-0.5" />
    </a>
  );
}
