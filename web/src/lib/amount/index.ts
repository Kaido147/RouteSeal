import { createRouteSealError } from '../errors/index.ts';

export const DEFAULT_ASSET_DECIMALS = 7;

/** Maximum allowed atomic amount per DEC-04 & Classic SAC 64-bit trustline cap (`i64::MAX`). */
export const MAX_AMOUNT_ATOMIC = 9_223_372_036_854_775_807n;
export const MAX_AMOUNT_ATOMIC_STRING = '9223372036854775807';

const UNSIGNED_DECIMAL_RE = /^\d+(?:\.\d+)?$/;
const UNSIGNED_INTEGER_RE = /^\d+$/;

function assertValidDecimals(decimals: number): number {
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 18) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Invalid Asset Precision',
      message: `Asset decimals must be an integer between 0 and 18 (received ${String(decimals)}).`,
      recommendedAction: 'Reload asset metadata from the Testnet token contract and try again.',
      technicalDetails: `Invalid decimals=${String(decimals)}`,
    });
  }
  return decimals;
}

/**
 * Exact decimal-string to atomic `bigint` converter (zero floating-point math).
 * Enforces positive integer result `1 <= amountAtomic <= i64::MAX` per DEC-04.
 */
export function parseDecimalToAtomicBigInt(
  displayAmount: string,
  decimals: number = DEFAULT_ASSET_DECIMALS,
): bigint {
  const precision = assertValidDecimals(decimals);

  if (typeof displayAmount !== 'string') {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Invalid Payment Amount',
      message: 'Enter a valid positive amount.',
      recommendedAction: 'Provide the payment amount as a positive base-10 decimal string.',
      technicalDetails: `Expected string amount, received ${typeof displayAmount}`,
    });
  }

  const trimmed = displayAmount.trim();
  if (!UNSIGNED_DECIMAL_RE.test(trimmed)) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Invalid Payment Amount',
      message: 'Enter a valid positive amount.',
      recommendedAction:
        'Use digits and at most one decimal point (no negative signs, commas, or scientific notation).',
      technicalDetails: `Malformed decimal amount: "${displayAmount}"`,
    });
  }

  const dotIndex = trimmed.indexOf('.');
  const wholePart = dotIndex === -1 ? trimmed : trimmed.slice(0, dotIndex);
  const fracPart = dotIndex === -1 ? '' : trimmed.slice(dotIndex + 1);

  if (fracPart.length > precision) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Too Many Decimal Places',
      message: `Amount exceeds the asset precision of ${precision} decimal places.`,
      recommendedAction: `Enter an amount with at most ${precision} fractional digits.`,
      technicalDetails: `fracPart.length=${fracPart.length} > decimals=${precision} for "${trimmed}"`,
    });
  }

  const paddedFrac = fracPart.padEnd(precision, '0');
  const combinedDigits = `${wholePart}${paddedFrac}`;
  const atomic = BigInt(combinedDigits);

  if (atomic <= 0n) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Amount Must Be Positive',
      message: 'Enter a valid positive amount.',
      recommendedAction: 'Specify an amount strictly greater than zero.',
      technicalDetails: `Parsed atomic amount <= 0 from "${trimmed}"`,
    });
  }

  if (atomic > MAX_AMOUNT_ATOMIC) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Amount Exceeds Maximum Limit',
      message: 'Amount exceeds the maximum supported Classic SAC trustline ceiling.',
      recommendedAction: `Enter an amount at or below ${formatAtomicToDecimal(MAX_AMOUNT_ATOMIC, precision)}.`,
      technicalDetails: `Parsed atomic amount ${atomic.toString(10)} > MAX_AMOUNT_ATOMIC (${MAX_AMOUNT_ATOMIC_STRING})`,
    });
  }

  return atomic;
}

/**
 * Exact decimal-string to atomic base-10 string conversion (DEC-04).
 * Never uses `parseFloat` or IEEE-754 floating point arithmetic.
 */
export function parseDecimalToAtomic(
  displayAmount: string,
  decimals: number = DEFAULT_ASSET_DECIMALS,
): string {
  return parseDecimalToAtomicBigInt(displayAmount, decimals).toString(10);
}

export interface FormatAtomicOptions {
  /** Trim trailing zeros after the decimal point (default `false` — preserves full precision). */
  trimTrailingZeros?: boolean;
  /** Minimum fraction digits to preserve when `trimTrailingZeros` is `true` (default `0`). */
  minFractionDigits?: number;
}

/**
 * Exact atomic integer (`bigint` or base-10 string) to decimal string formatter.
 * Preserves full trailing decimal precision by default (e.g. `"1250000000"` with 7 decimals → `"125.0000000"`).
 */
export function formatAtomicToDecimal(
  amountAtomic: string | bigint,
  decimals: number = DEFAULT_ASSET_DECIMALS,
  options?: FormatAtomicOptions,
): string {
  const precision = assertValidDecimals(decimals);

  let value: bigint;
  if (typeof amountAtomic === 'bigint') {
    value = amountAtomic;
  } else if (typeof amountAtomic === 'string') {
    const trimmed = amountAtomic.trim();
    if (!UNSIGNED_INTEGER_RE.test(trimmed)) {
      throw createRouteSealError({
        layer: 'validation',
        prdCode: 'ERR_INVALID_AMOUNT',
        title: 'Invalid Atomic Amount',
        message: 'Atomic amount must be a non-negative base-10 integer string.',
        recommendedAction: 'Check the on-chain or payload atomic amount representation.',
        technicalDetails: `Invalid atomic amount string: "${amountAtomic}"`,
      });
    }
    value = BigInt(trimmed);
  } else {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Invalid Atomic Amount',
      message: 'Atomic amount must be a bigint or base-10 integer string.',
      recommendedAction: 'Check the atomic amount input.',
      technicalDetails: `Unexpected type for amountAtomic: ${typeof amountAtomic}`,
    });
  }

  if (value < 0n) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_AMOUNT',
      title: 'Negative Atomic Amount',
      message: 'Atomic amount cannot be negative.',
      recommendedAction: 'Provide a non-negative atomic integer.',
      technicalDetails: `Negative atomic amount: ${value.toString(10)}`,
    });
  }

  if (precision === 0) {
    return value.toString(10);
  }

  const digits = value.toString(10).padStart(precision + 1, '0');
  const whole = digits.slice(0, digits.length - precision);
  let frac = digits.slice(digits.length - precision);

  if (options?.trimTrailingZeros) {
    const minFrac = Math.min(precision, Math.max(0, options.minFractionDigits ?? 0));
    let end = frac.length;
    while (end > minFrac && frac.charCodeAt(end - 1) === 48) {
      end--;
    }
    frac = frac.slice(0, end);
    return frac.length > 0 ? `${whole}.${frac}` : whole;
  }

  return `${whole}.${frac}`;
}
