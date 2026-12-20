import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../amount/index.ts';
import type { PaymentCacheRecord } from '../api/types.ts';

export const PAYMENTS_CSV_HEADERS = [
  'mandate_id',
  'tx_state',
  'onchain_status',
  'amount_rsdemo',
  'asset',
  'recipient',
  'buyer',
  'route_version',
  'settled_ledger',
  'settled_at',
  'tx_hash',
  'verify_url',
] as const;

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const NEEDS_QUOTING_RE = /[",\r\n]/;

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection) and applies RFC 4180 quoting.
 * Cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with `'`.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  if (NEEDS_QUOTING_RE.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatCsvRow(cells: readonly unknown[]): string {
  return cells.map((cell) => sanitizeCsvCell(cell)).join(',');
}

export interface PaymentCsvInput extends PaymentCacheRecord {
  readonly routeVersion?: number | null;
}

export interface BuildPaymentsCsvOptions {
  readonly baseUrl?: string;
  readonly assetDecimals?: number;
  readonly assetLabel?: string;
}

function buildVerifyUrl(mandateIdHex: string, txHash: string | null, baseUrl?: string): string {
  const origin = (baseUrl ?? '').replace(/\/+$/, '');
  const path = `/verify/${encodeURIComponent(mandateIdHex)}`;
  const query = txHash ? `?tx=${encodeURIComponent(txHash)}` : '';
  return `${origin}${path}${query}`;
}

/**
 * Generates an RFC 4180, formula-sanitized CSV string for payment history records.
 */
export function buildPaymentsCsv(
  payments: readonly PaymentCsvInput[],
  options: BuildPaymentsCsvOptions = {},
): string {
  const decimals = options.assetDecimals ?? DEFAULT_ASSET_DECIMALS;
  const assetLabel = options.assetLabel ?? 'RSDEMO (Demo Token — Not USDC)';
  const lines: string[] = [formatCsvRow(PAYMENTS_CSV_HEADERS)];

  for (const payment of payments) {
    const amountDisplay = formatAtomicToDecimal(payment.amountAtomic, decimals);
    const verifyUrl = buildVerifyUrl(payment.mandateIdHex, payment.txHash, options.baseUrl);
    lines.push(
      formatCsvRow([
        payment.mandateIdHex,
        payment.txState,
        payment.onchainStatus,
        amountDisplay,
        `${assetLabel} (${payment.assetContract})`,
        payment.recipientAddress,
        payment.buyerAddress,
        payment.routeVersion !== undefined && payment.routeVersion !== null
          ? `v${payment.routeVersion}`
          : '',
        payment.settledLedger !== null ? String(payment.settledLedger) : '',
        payment.settledLedger !== null ? payment.verifiedAt : '',
        payment.txHash ?? '',
        verifyUrl,
      ]),
    );
  }

  return `${lines.join('\r\n')}\r\n`;
}

export function triggerCsvDownload(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
