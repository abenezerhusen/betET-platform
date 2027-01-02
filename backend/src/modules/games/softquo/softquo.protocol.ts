/**
 * Golden Race / Spinmatic (SoftQuo seamless wallet) — protocol constants.
 *
 * Response envelope (all wallet replies):
 *   success  { "status": true,  "code": 200, "message": "Success", "data": { … } }
 *   error    { "status": false, "code": <int>, "message": "…" }           (no data)
 *
 * `code` is an integer SoftQuo matches on; `status:false` is treated as an error
 * even when code is 200.
 *
 * FIELD ORDERS below are the documented concatenation orders for the MD5
 * fingerprint (request in, response out). They are centralized here precisely so
 * that, if SoftQuo's automated wallet test flags an order mismatch, it is a
 * one-line fix in this file and nowhere else.  ⚠️ The request orders come from
 * the SoftQuo v3 spec notes; the debit/credit/rollback RESPONSE orders are the
 * best-known shape and MUST be confirmed against the live wallet-test tool
 * before go-live.
 */

/** SoftQuo wallet error codes (the subset we emit). */
export const SoftquoError = {
  INVALID_PLATFORM: 102,
  MALFORMED_REQUEST: 103,
  UNKNOWN_REQUEST: 104,
  SERVICES_UNAVAILABLE: 105, // retryable
  INVALID_TOKEN: 106,
  INSUFFICIENT_FUNDS: 107,
  ACCOUNT_LOCKED: 108,
  WAGER_LIMIT: 109,
  TRANSACTION_FAILED: 110,
  UNSUPPORTED_GAMEID: 111,
  GAME_CYCLE_MISSING: 112,
  BAD_SESSION_PARAMS: 113,
  WRONG_PLAYER_FOR_TOKEN: 114,
  GAME_CYCLE_EXISTS: 115,
  TRANSACTION_ALREADY_EXISTS: 116, // duplicate debit/credit
  TRANSACTION_DOES_NOT_EXIST: 117, // rollback of unknown txn
  GAME_CYCLE_ALREADY_CLOSED: 118,
  GENERAL_ERROR: 500,
} as const;

export const SoftquoErrorText: Record<number, string> = {
  102: 'Invalid platform',
  103: 'Malformed request',
  104: 'Unknown request',
  105: 'Services temporarily unavailable',
  106: 'Invalid token',
  107: 'Insufficient funds',
  108: 'Account locked',
  109: 'Wager limit exceeded',
  110: 'Transaction failed',
  111: 'Unsupported gameId',
  112: 'Game cycle missing',
  113: 'Bad session parameters',
  114: 'Wrong playerId for token',
  115: 'Game cycle already exists',
  116: 'Transaction already exists',
  117: 'Transaction does not exist',
  118: 'Game cycle already closed',
  500: 'General error',
};

/* ---------------------------------------------------------------------- */
/* Request fingerprint field orders (values concatenated, no separators).  */
/* The `action` value is the method name SoftQuo sends (login/balance/…).   */
/* ---------------------------------------------------------------------- */
export const REQUEST_FINGERPRINT_ORDER = {
  login: ['action', 'token', 'gameId', 'clientPlatform', 'clientIp', 'timestamp', 'requestId', 'siteId'],
  balance: ['action', 'sessionId', 'gameId', 'playerId', 'group', 'currency', 'timestamp', 'requestId', 'siteId'],
  debit: [
    'action', 'sessionId', 'gameId', 'playerId', 'group', 'currency',
    'gameCycle', 'transactionId', 'transactionAmount', 'transactionCategory',
    'timestamp', 'requestId', 'siteId',
  ],
  credit: [
    'action', 'sessionId', 'gameId', 'playerId', 'group', 'currency',
    'gameCycle', 'transactionId', 'transactionAmount', 'transactionCategory',
    'gameCycleClosed', 'timestamp', 'requestId', 'siteId',
  ],
  rollback: [
    'action', 'sessionId', 'gameId', 'playerId', 'group', 'currency',
    'gameCycle', 'transactionId', 'transactionAmount', 'transactionCategory',
    'transactionType', 'timestamp', 'requestId', 'siteId',
  ],
  logout: ['action', 'sessionId', 'gameId', 'playerId', 'timestamp', 'requestId', 'siteId'],
} as const;

/* ---------------------------------------------------------------------- */
/* Response `data` fingerprint field orders (what WE sign on the way out).  */
/* ---------------------------------------------------------------------- */
export const RESPONSE_FINGERPRINT_ORDER = {
  login: ['playerId', 'currency', 'playerNickname', 'balance', 'sessionId', 'group', 'timestamp', 'requestId'],
  balance: ['playerId', 'currency', 'balance', 'sessionId', 'group', 'timestamp', 'requestId'],
  debit: ['playerId', 'currency', 'balance', 'sessionId', 'group', 'transactionId', 'timestamp', 'requestId'],
  credit: ['playerId', 'currency', 'balance', 'oldBalance', 'sessionId', 'group', 'transactionId', 'timestamp', 'requestId'],
  rollback: ['playerId', 'currency', 'balance', 'sessionId', 'group', 'transactionId', 'timestamp', 'requestId'],
  logout: ['playerId', 'sessionId', 'timestamp', 'requestId'],
} as const;

export type SoftquoMethod = keyof typeof REQUEST_FINGERPRINT_ORDER;

export interface SoftquoOk {
  status: true;
  code: 200;
  message: string;
  data: Record<string, unknown>;
}

export interface SoftquoErr {
  status: false;
  code: number;
  message: string;
}

export function softquoOk(data: Record<string, unknown>): SoftquoOk {
  return { status: true, code: 200, message: 'Success', data };
}

export function softquoError(code: number, message?: string): SoftquoErr {
  return { status: false, code, message: message ?? SoftquoErrorText[code] ?? 'Error' };
}

/**
 * Format a money value the SoftQuo way: a fixed 2-decimal string (e.g.
 * "2490.86"). Returning a string keeps the exact 2dp form in JSON and in the
 * fingerprint (where byte-exactness matters).
 */
export function toAmount2dp(value: string | number): string {
  const n = typeof value === 'number' ? value : Number(value);
  return (Number.isFinite(n) ? n : 0).toFixed(2);
}
