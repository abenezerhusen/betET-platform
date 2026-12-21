/**
 * Pascal Games (BetConstruct RGS) — protocol constants and response shapes.
 *
 * Every wallet response carries HasError / ErrorId / ErrorDescription. On
 * success ErrorId is 0 and HasError is false. The error ids below are the
 * exact values the spec requires us to return (spec §Error codes).
 */

/** Wallet error ids (spec §Error codes). */
export const BcError = {
  WRONG_PLAYER_ID: 8,
  NOT_ENOUGH_BALANCE: 21,
  PLAYER_BLOCKED: 29,
  INVALID_TOKEN: 102,
  TRANSACTION_NOT_FOUND: 107, // Rollback for an unknown RGSTransactionId
  WRONG_TRANSACTION_AMOUNT: 109,
  TRANSACTION_ALREADY_COMPLETE: 110, // repeated Withdraw / WithdrawAndDeposit
  DEPOSIT_ALREADY_RECEIVED: 111, // repeated Deposit
  INVALID_BONUS_DEF_ID: 125,
  GENERAL_ERROR: 130,
} as const;

export const BcErrorText: Record<number, string> = {
  8: 'Wrong player id',
  21: 'Not enough balance',
  29: 'Player is blocked',
  102: 'Invalid token',
  107: 'Transaction not found',
  109: 'Wrong transaction amount',
  110: 'Transaction already complete',
  111: 'The deposit transaction already received',
  125: 'Invalid bonus definition id',
  130: 'General error',
};

/** TypeId — why money is moving (spec §Transaction types). */
export const BcTypeId = {
  TIP: -9,
  BET: -1,
  DO_BET_WIN: 0,
  WIN: 1,
  CASHBACK: 9,
} as const;

/** devicetypeid for the launch URL (spec §Launch game). */
export const BcDeviceType = {
  WEB: 1,
  MOBILE_WEB: 2,
  IOS: 3,
  ANDROID: 4,
} as const;

export interface BcOk extends Record<string, unknown> {
  HasError: false;
  ErrorId: 0;
  ErrorDescription: '';
}

export interface BcErr extends Record<string, unknown> {
  HasError: true;
  ErrorId: number;
  ErrorDescription: string;
}

/** Build an error response. Extra fields (e.g. TotalBalance/Token on a
 *  successful-but-idempotent reply) are merged in by the caller instead. */
export function bcError(errorId: number, description?: string): BcErr {
  return {
    HasError: true,
    ErrorId: errorId,
    ErrorDescription: description ?? BcErrorText[errorId] ?? 'Error',
  };
}

/** Build a success envelope; merge method-specific fields via `extra`. */
export function bcOk(extra: Record<string, unknown> = {}): BcOk & Record<string, unknown> {
  return { HasError: false, ErrorId: 0, ErrorDescription: '', ...extra };
}

/**
 * Format a balance the way the spec's examples do: a JSON number with no
 * forced decimal padding (e.g. 250.5, 248.0 → 248). We return a number so
 * JSON.stringify emits it as a bare number.
 */
export function toAmountNumber(value: string | number): number {
  return typeof value === 'number' ? value : Number(value);
}
