import { describe, expect, it } from 'vitest';
import { RouteSealMappedError } from '../errors/index.ts';
import {
  DEFAULT_ASSET_DECIMALS,
  MAX_AMOUNT_ATOMIC,
  MAX_AMOUNT_ATOMIC_STRING,
  formatAtomicToDecimal,
  parseDecimalToAtomic,
  parseDecimalToAtomicBigInt,
} from './index.ts';

describe('exact decimal <-> atomic amount converter (DEC-04)', () => {
  it('converts whole and fractional decimal strings without floating-point precision loss', () => {
    expect(DEFAULT_ASSET_DECIMALS).toBe(7);
    expect(parseDecimalToAtomic('125', 7)).toBe('1250000000');
    expect(parseDecimalToAtomic('125.5', 7)).toBe('1255000000');
    expect(parseDecimalToAtomic('0.0000001', 7)).toBe('1');
    expect(parseDecimalToAtomic('0.1', 7)).toBe('1000000');
    expect(parseDecimalToAtomic('0.3', 7)).toBe('3000000');
    // Values above Number.MAX_SAFE_INTEGER (2^53 - 1 = 9007199254740991) remain exact
    expect(parseDecimalToAtomic('922337203685.4775807', 7)).toBe(MAX_AMOUNT_ATOMIC_STRING);
    expect(parseDecimalToAtomicBigInt('922337203685.4775807', 7)).toBe(MAX_AMOUNT_ATOMIC);
    expect(parseDecimalToAtomic('42', 0)).toBe('42');
    expect(parseDecimalToAtomic(' 10.0500 ', 4)).toBe('100500');
  });

  it('rejects zero, negative, malformed, over-precision, and > i64::MAX amounts', () => {
    const invalidCases: Array<[string, number]> = [
      ['0', 7],
      ['0.0000000', 7],
      ['-1', 7],
      ['-0.01', 7],
      ['', 7],
      ['   ', 7],
      ['.5', 7],
      ['5.', 7],
      ['1.2.3', 7],
      ['1e5', 7],
      ['1,000', 7],
      ['0.00000001', 7], // 8 decimals > 7
      ['1.5', 0], // fractional with 0 decimals
      ['922337203685.4775808', 7], // i64::MAX + 1
      ['99999999999999999999', 7],
    ];

    for (const [val, decimals] of invalidCases) {
      expect(() => parseDecimalToAtomic(val, decimals)).toThrow(RouteSealMappedError);
      try {
        parseDecimalToAtomic(val, decimals);
      } catch (err) {
        expect(err).toBeInstanceOf(RouteSealMappedError);
        expect((err as RouteSealMappedError).prdCode).toBe('ERR_INVALID_AMOUNT');
      }
    }
  });

  it('formats atomic strings and bigints with exact trailing decimal precision', () => {
    expect(formatAtomicToDecimal('1250000000', 7)).toBe('125.0000000');
    expect(formatAtomicToDecimal(1250000000n, 7)).toBe('125.0000000');
    expect(formatAtomicToDecimal('1', 7)).toBe('0.0000001');
    expect(formatAtomicToDecimal(0n, 7)).toBe('0.0000000');
    expect(formatAtomicToDecimal(MAX_AMOUNT_ATOMIC, 7)).toBe('922337203685.4775807');
    expect(formatAtomicToDecimal('42', 0)).toBe('42');
    expect(formatAtomicToDecimal('1255000000', 7, { trimTrailingZeros: true })).toBe('125.5');
    expect(
      formatAtomicToDecimal('1250000000', 7, { trimTrailingZeros: true, minFractionDigits: 2 }),
    ).toBe('125.00');
  });

  it('rejects negative or malformed atomic inputs and invalid decimals', () => {
    expect(() => formatAtomicToDecimal(-1n, 7)).toThrow(RouteSealMappedError);
    expect(() => formatAtomicToDecimal('12.34', 7)).toThrow(RouteSealMappedError);
    expect(() => formatAtomicToDecimal('abc', 7)).toThrow(RouteSealMappedError);
    expect(() => parseDecimalToAtomic('10', -1)).toThrow(RouteSealMappedError);
    expect(() => parseDecimalToAtomic('10', 19)).toThrow(RouteSealMappedError);
  });
});
