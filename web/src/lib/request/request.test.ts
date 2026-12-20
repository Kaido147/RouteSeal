import { describe, expect, it } from 'vitest';
import { DEFAULT_TESTNET_CONFIG } from '../config.ts';
import { RouteSealMappedError } from '../errors/index.ts';
import { computeInvoiceCommitments } from '../invoice/index.ts';
import type { PaymentRequestPayload } from '../types.ts';
import {
  MAX_PAYMENT_REQUEST_MEMO_CHARS,
  PAYMENT_REQUEST_SCHEMA,
  buildPaymentRequestUrl,
  decodePaymentRequestFragment,
  encodePaymentRequestFragment,
  parsePaymentRequestJson,
  validatePaymentRequestPayload,
} from './index.ts';

// Valid public Testnet keys from deployments/testnet.json (zero secrets)
const BUYER = 'GCJFFUZEAEGUMUVKSQGMUJPSYEM74F3UN5V5KVQQ4M62Q2PHQPNMA3XH';
const RECIPIENT_V1 = 'GBV6IYCANILCAW4OEP2YJH2NLEKPF6A6EZJTXAU557LJUFY4AS64Q35X';
const MERCHANT_ID = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20';

function makeValidPayload(overrides?: Partial<PaymentRequestPayload>): PaymentRequestPayload {
  return {
    schema: PAYMENT_REQUEST_SCHEMA,
    merchantId: MERCHANT_ID,
    supplierInvoiceId: 'INV-2026-0042',
    buyer: BUYER,
    claimedRecipient: RECIPIENT_V1,
    claimedRouteVersion: 1,
    assetContractId: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
    amountAtomic: '1250000000',
    expiresAt: 1_800_000_000,
    memo: 'Q4 Demo Hardware Shipment — café #1',
    ...overrides,
  };
}

describe('stateless payment request codec (DEC-10)', () => {
  it('round-trips valid payloads across #p=..., p=..., raw base64url, full URL, and JSON', () => {
    const payload = makeValidPayload();
    const encoded = encodePaymentRequestFragment(payload);

    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePaymentRequestFragment(encoded)).toEqual(payload);
    expect(decodePaymentRequestFragment(`p=${encoded}`)).toEqual(payload);
    expect(decodePaymentRequestFragment(`#p=${encoded}`)).toEqual(payload);

    const url = buildPaymentRequestUrl('https://routeseal.demo/', 'req-0042', payload);
    expect(url).toBe(`https://routeseal.demo/pay/req-0042#p=${encoded}`);
    expect(decodePaymentRequestFragment(url)).toEqual(payload);

    expect(parsePaymentRequestJson(JSON.stringify(payload))).toEqual(payload);
  });

  it('strips unexpected fields from pasted JSON while preserving valid optional memo', () => {
    const payload = makeValidPayload({ memo: undefined });
    const withExtras = { ...payload, extraField: 'ignored', __proto__: { polluted: true } };
    const decoded = parsePaymentRequestJson(JSON.stringify(withExtras));
    expect(decoded).toEqual({
      schema: payload.schema,
      merchantId: payload.merchantId,
      supplierInvoiceId: payload.supplierInvoiceId,
      buyer: payload.buyer,
      claimedRecipient: payload.claimedRecipient,
      claimedRouteVersion: payload.claimedRouteVersion,
      assetContractId: payload.assetContractId,
      amountAtomic: payload.amountAtomic,
      expiresAt: payload.expiresAt,
    });
    expect('extraField' in decoded).toBe(false);
  });

  it('safely throws structured RouteSealUiError on malformed base64, invalid JSON, and oversized payloads', () => {
    const invalidFragments = [
      '',
      '   ',
      '#',
      '#p=',
      '#other=abc',
      '#p=not!valid@base64',
      '#p=a', // length % 4 === 1
      '#p=e30', // "{}" missing schema/fields
      `#p=${'A'.repeat(6000)}`, // oversized
    ];

    for (const frag of invalidFragments) {
      expect(() => decodePaymentRequestFragment(frag)).toThrow(RouteSealMappedError);
      try {
        decodePaymentRequestFragment(frag);
      } catch (err) {
        expect(err).toBeInstanceOf(RouteSealMappedError);
        expect((err as RouteSealMappedError).uiError.layer).toBe('validation');
        expect((err as RouteSealMappedError).uiError.prdCode).toBe('ERR_INVALID_PAYMENT_REQUEST');
      }
    }

    expect(() => parsePaymentRequestJson('{broken json')).toThrow(RouteSealMappedError);
    expect(() => parsePaymentRequestJson('[]')).toThrow(RouteSealMappedError);
    expect(() => parsePaymentRequestJson(' '.repeat(5000))).toThrow(RouteSealMappedError);
  });

  it('strictly validates schema, merchantId, StrKeys, routeVersion, amountAtomic, expiresAt, and memo', () => {
    const invalidPayloads: unknown[] = [
      { ...makeValidPayload(), schema: 'wrong.v1' },
      { ...makeValidPayload(), merchantId: 'ABCD'.repeat(16) }, // uppercase hex rejected
      { ...makeValidPayload(), merchantId: '0102' },
      { ...makeValidPayload(), supplierInvoiceId: '   ' },
      { ...makeValidPayload(), supplierInvoiceId: 'INV\u0000BAD' },
      { ...makeValidPayload(), buyer: 'GBADKEY' },
      { ...makeValidPayload(), buyer: DEFAULT_TESTNET_CONFIG.contractId }, // C... instead of G...
      { ...makeValidPayload(), claimedRecipient: 'NOT_A_KEY' },
      { ...makeValidPayload(), claimedRecipient: DEFAULT_TESTNET_CONFIG.contractId }, // C... rejected in v1 (PROD-10)
      { ...makeValidPayload(), claimedRecipient: DEFAULT_TESTNET_CONFIG.allowedAssetContractId }, // C... SAC rejected in v1
      { ...makeValidPayload(), assetContractId: BUYER }, // G... instead of C...
      { ...makeValidPayload(), claimedRouteVersion: 0 },
      { ...makeValidPayload(), claimedRouteVersion: 1.5 },
      { ...makeValidPayload(), amountAtomic: '0' },
      { ...makeValidPayload(), amountAtomic: '-10' },
      { ...makeValidPayload(), amountAtomic: '9223372036854775808' }, // i64::MAX + 1
      { ...makeValidPayload(), expiresAt: 0 },
      { ...makeValidPayload(), expiresAt: -100 },
      { ...makeValidPayload(), memo: 'x'.repeat(MAX_PAYMENT_REQUEST_MEMO_CHARS + 1) },
      { ...makeValidPayload(), memo: 'bad\0memo' },
    ];

    for (const candidate of invalidPayloads) {
      expect(() => parsePaymentRequestJson(JSON.stringify(candidate))).toThrow(
        RouteSealMappedError,
      );
    }
  });

  it('rejects C... contract StrKey as claimedRecipient and stays aligned with computeInvoiceCommitments (PROD-10)', async () => {
    const withContractRecipient = makeValidPayload({
      claimedRecipient: DEFAULT_TESTNET_CONFIG.contractId,
    });
    expect(() => validatePaymentRequestPayload(withContractRecipient)).toThrow(
      RouteSealMappedError,
    );
    try {
      validatePaymentRequestPayload(withContractRecipient);
    } catch (err) {
      expect(err).toBeInstanceOf(RouteSealMappedError);
      expect((err as RouteSealMappedError).uiError.prdCode).toBe('ERR_INVALID_PAYMENT_REQUEST');
      expect((err as RouteSealMappedError).uiError.message).toContain('G...');
    }

    // Any payload passing validatePaymentRequestPayload must also succeed in computeInvoiceCommitments
    const valid = validatePaymentRequestPayload(makeValidPayload());
    const commitments = await computeInvoiceCommitments({
      network: DEFAULT_TESTNET_CONFIG.networkPassphrase,
      contractId: DEFAULT_TESTNET_CONFIG.contractId,
      assetContractId: valid.assetContractId,
      buyer: valid.buyer,
      recipient: valid.claimedRecipient,
      merchantId: valid.merchantId,
      supplierInvoiceId: valid.supplierInvoiceId,
      amountAtomic: valid.amountAtomic,
      routeVersion: valid.claimedRouteVersion,
      expiresAt: valid.expiresAt,
    });
    expect(commitments.invoiceKeyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(commitments.invoiceDigestHex).toMatch(/^[0-9a-f]{64}$/);
  });
});
