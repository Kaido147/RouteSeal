import { describe, expect, it } from 'vitest';
import type { PaymentCacheRecord } from '../api/types.ts';
import {
  PAYMENTS_CSV_HEADERS,
  buildPaymentsCsv,
  formatCsvRow,
  sanitizeCsvCell,
} from './csv.ts';

describe('CSV export & formula sanitization', () => {
  it('prefixes formula-injection triggers (=, +, -, @, \\t, \\r) with a single quote', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeCsvCell('\r=1+1')).toBe(`"'\r=1+1"`);
  });

  it('quotes commas, double quotes, and newlines per RFC 4180', () => {
    expect(sanitizeCsvCell('hello, world')).toBe('"hello, world"');
    expect(sanitizeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(sanitizeCsvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(sanitizeCsvCell('=SUM(A1,A2)')).toBe(`"'=SUM(A1,A2)"`);
    expect(sanitizeCsvCell(null)).toBe('');
    expect(sanitizeCsvCell(undefined)).toBe('');
  });

  it('formats rows with comma separators', () => {
    expect(formatCsvRow(['a', 'b,c', '=1+1'])).toBe(`a,"b,c",'=1+1`);
  });

  it('exports settled summary columns with exact atomic-to-decimal conversion and CRLF endings', () => {
    const sample: PaymentCacheRecord = {
      mandateIdHex: 'a'.repeat(64),
      merchantIdHex: 'b'.repeat(64),
      buyerAddress: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
      recipientAddress: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
      assetContract: 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ',
      amountAtomic: '150000000',
      txHash: 'c'.repeat(64),
      onchainStatus: 'Settled',
      txState: 'verified_settlement',
      createdLedger: 6326800,
      settledLedger: 6326872,
      verifiedAt: '2026-12-20T09:00:00.000Z',
    };

    const csv = buildPaymentsCsv([{ ...sample, routeVersion: 2 }], {
      baseUrl: 'https://routeseal.example',
    });

    const lines = csv.split('\r\n');
    expect(lines[lines.length - 1]).toBe('');
    expect(lines[0]).toBe(PAYMENTS_CSV_HEADERS.join(','));
    expect(lines[1]).toContain('15.0000000');
    expect(lines[1]).toContain('verified_settlement');
    expect(lines[1]).toContain('v2');
    expect(lines[1]).toContain('6326872');
    expect(lines[1]).toContain(
      `https://routeseal.example/verify/${'a'.repeat(64)}?tx=${'c'.repeat(64)}`,
    );
  });

  it('handles pending/unsettled rows without settled_ledger or tx_hash', () => {
    const pending: PaymentCacheRecord = {
      mandateIdHex: 'd'.repeat(64),
      merchantIdHex: 'e'.repeat(64),
      buyerAddress: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
      recipientAddress: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
      assetContract: 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ',
      amountAtomic: '5000000',
      txHash: null,
      onchainStatus: 'Active',
      txState: 'pending_confirmation',
      createdLedger: 6326900,
      settledLedger: null,
      verifiedAt: '2026-12-20T09:05:00.000Z',
    };

    const csv = buildPaymentsCsv([pending]);
    const rows = csv.trimEnd().split('\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain('0.5000000');
    expect(rows[1]).toContain('pending_confirmation');
    expect(rows[1]).toContain(`/verify/${'d'.repeat(64)}`);
  });
});
