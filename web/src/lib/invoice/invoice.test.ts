import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  INVOICE_DIGEST_SCHEMA,
  InvoiceValidationError,
  assertValidSchema,
  buildCanonicalInvoiceDigestPayload,
  canonicalizeJcs,
  computeInvoiceCommitments,
  computeInvoiceDigest,
  normalizeSupplierInvoiceId,
  type CanonicalInvoiceDigestPayload,
  type InvoiceDigestPayloadInput,
} from './index.ts';

interface ValidVector {
  id: string;
  description: string;
  rawInput: {
    supplierInvoiceIdRaw: string;
    normalizedSupplierInvoiceId: string;
    payload: CanonicalInvoiceDigestPayload;
  };
  expectedCanonicalJcsUtf8: string;
  expectedInvoiceKeyPreimageHex: string;
  expectedInvoiceKeyHex: string;
  expectedInvoiceDigestHex: string;
}

interface InvalidSupplierInvoiceIdVector {
  id: string;
  description: string;
  supplierInvoiceIdRaw: string;
  expectedErrorCode: string;
}

interface EquivalencePair {
  id: string;
  description: string;
  leftVectorId: string;
  rightVectorId: string;
  expectSameInvoiceKey: boolean;
  expectSameInvoiceDigest: boolean;
}

interface SchemaValidationVector {
  id: string;
  description: string;
  payload: Record<string, unknown>;
  expectValid: boolean;
  expectedSchema?: string;
  expectedCanonicalJcsUtf8?: string;
  expectedInvoiceDigestHex?: string;
  expectedErrorCode?: string;
}

interface GoldenVectorFile {
  specVersion: string;
  algorithms: {
    digestSerialization: string;
    keyFraming: string;
    hash: string;
  };
  validVectors: ValidVector[];
  invalidSupplierInvoiceIdVectors: InvalidSupplierInvoiceIdVector[];
  equivalencePairs: EquivalencePair[];
  schemaValidationVectors: SchemaValidationVector[];
}

const vectorFilePath = resolve(__dirname, '../../../../test-vectors/invoice-digest-v1.json');
const goldenVectors = JSON.parse(readFileSync(vectorFilePath, 'utf8')) as GoldenVectorFile;

describe('RouteSeal invoice canonicalization & golden vectors', () => {
  it('loads test-vectors/invoice-digest-v1.json with expected metadata', () => {
    expect(goldenVectors.specVersion).toBe('routeseal.test-vectors.v1');
    expect(goldenVectors.algorithms).toEqual({
      digestSerialization: 'RFC8785-JCS-UTF8',
      keyFraming: 'u32be-length-prefixed-v1',
      hash: 'SHA-256',
    });
    expect(goldenVectors.validVectors.length).toBeGreaterThanOrEqual(10);
    expect(goldenVectors.invalidSupplierInvoiceIdVectors.length).toBeGreaterThanOrEqual(6);
    expect(goldenVectors.equivalencePairs.length).toBeGreaterThanOrEqual(2);
    expect(goldenVectors.schemaValidationVectors.length).toBe(6);
  });

  it.each(goldenVectors.validVectors)(
    'matches valid golden vector $id',
    async (vec) => {
      expect(normalizeSupplierInvoiceId(vec.rawInput.supplierInvoiceIdRaw)).toBe(
        vec.rawInput.normalizedSupplierInvoiceId,
      );

      const result = await computeInvoiceCommitments({
        ...vec.rawInput.payload,
        supplierInvoiceId: vec.rawInput.supplierInvoiceIdRaw,
      });

      expect(result.normalizedSupplierInvoiceId).toBe(
        vec.rawInput.normalizedSupplierInvoiceId,
      );
      expect(result.canonicalJcsUtf8).toBe(vec.expectedCanonicalJcsUtf8);
      expect(result.preimageHex).toBe(vec.expectedInvoiceKeyPreimageHex);
      expect(result.invoiceKeyHex).toBe(vec.expectedInvoiceKeyHex);
      expect(result.invoiceDigestHex).toBe(vec.expectedInvoiceDigestHex);
    },
  );

  it.each(goldenVectors.invalidSupplierInvoiceIdVectors)(
    'rejects invalid supplierInvoiceId vector $id with $expectedErrorCode',
    (vec) => {
      let caught: unknown;
      try {
        normalizeSupplierInvoiceId(vec.supplierInvoiceIdRaw);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(InvoiceValidationError);
      expect((caught as InvoiceValidationError).code).toBe(vec.expectedErrorCode);
    },
  );

  it.each(goldenVectors.equivalencePairs)(
    'verifies equivalence pair $id',
    async (pair) => {
      const left = goldenVectors.validVectors.find((v) => v.id === pair.leftVectorId);
      const right = goldenVectors.validVectors.find((v) => v.id === pair.rightVectorId);
      expect(left).toBeDefined();
      expect(right).toBeDefined();

      const leftRes = await computeInvoiceCommitments({
        ...left!.rawInput.payload,
        supplierInvoiceId: left!.rawInput.supplierInvoiceIdRaw,
      });
      const rightRes = await computeInvoiceCommitments({
        ...right!.rawInput.payload,
        supplierInvoiceId: right!.rawInput.supplierInvoiceIdRaw,
      });

      expect(leftRes.invoiceKeyHex === rightRes.invoiceKeyHex).toBe(
        pair.expectSameInvoiceKey,
      );
      expect(leftRes.invoiceDigestHex === rightRes.invoiceDigestHex).toBe(
        pair.expectSameInvoiceDigest,
      );
    },
  );

  it.each(goldenVectors.schemaValidationVectors)(
    'verifies schema validation vector $id',
    async (vec) => {
      const payloadInput = vec.payload as unknown as InvoiceDigestPayloadInput;

      if (vec.expectValid) {
        const canonicalPayload = buildCanonicalInvoiceDigestPayload(payloadInput);
        expect(canonicalPayload.schema).toBe(vec.expectedSchema ?? INVOICE_DIGEST_SCHEMA);

        const digestResult = await computeInvoiceDigest(payloadInput);
        expect(digestResult.payload.schema).toBe(vec.expectedSchema ?? INVOICE_DIGEST_SCHEMA);
        if (vec.expectedCanonicalJcsUtf8 !== undefined) {
          expect(digestResult.canonicalJcsUtf8).toBe(vec.expectedCanonicalJcsUtf8);
        }
        if (vec.expectedInvoiceDigestHex !== undefined) {
          expect(digestResult.invoiceDigestHex).toBe(vec.expectedInvoiceDigestHex);
        }
      } else {
        const expectedCode = vec.expectedErrorCode ?? 'INVALID_SCHEMA';

        let syncErr: unknown;
        try {
          buildCanonicalInvoiceDigestPayload(payloadInput);
        } catch (err) {
          syncErr = err;
        }
        expect(syncErr).toBeInstanceOf(InvoiceValidationError);
        expect((syncErr as InvoiceValidationError).code).toBe(expectedCode);

        await expect(computeInvoiceDigest(payloadInput)).rejects.toMatchObject({
          name: 'InvoiceValidationError',
          code: expectedCode,
        });

        expect(() => assertValidSchema(vec.payload.schema)).toThrowError(InvoiceValidationError);
      }
    },
  );

  it('assertValidSchema accepts undefined and v1, and rejects invalid strings and non-string values', () => {
    expect(assertValidSchema()).toBe(INVOICE_DIGEST_SCHEMA);
    expect(assertValidSchema(undefined)).toBe(INVOICE_DIGEST_SCHEMA);
    expect(assertValidSchema(INVOICE_DIGEST_SCHEMA)).toBe(INVOICE_DIGEST_SCHEMA);

    const invalidSchemas: unknown[] = [
      '',
      'routeseal.invoice-digest.v2',
      ' routeseal.invoice-digest.v1 ',
      null,
      123,
      true,
      false,
      {},
      [],
    ];
    for (const bad of invalidSchemas) {
      let caught: unknown;
      try {
        assertValidSchema(bad);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(InvoiceValidationError);
      expect((caught as InvoiceValidationError).code).toBe('INVALID_SCHEMA');
    }
  });

  it('preserves non-ASCII characters during ASCII-only uppercasing', () => {
    expect(normalizeSupplierInvoiceId('élan-β')).toBe('éLAN-β');
    expect(normalizeSupplierInvoiceId('İzmir-01')).toBe('İZMIR-01');
    // Non-ASCII whitespace (NBSP U+00A0) is not treated as ASCII whitespace
    expect(normalizeSupplierInvoiceId('\u00a0inv-1\u00a0')).toBe('\u00a0INV-1\u00a0');
  });

  it('serializes RFC 8785 JCS with UTF-16 code-unit key ordering and strict escaping', () => {
    // Supplementary plane surrogate pair (0xD83D 0xDE80) sorts before 0xE000 in UTF-16 code units
    const input = {
      '\ue000': 1,
      '🚀': 2,
      b: 'line\n\r\t\b\f"\\/\u0001\u001f',
      a: -0,
    };
    expect(canonicalizeJcs(input)).toBe(
      '{"a":0,"b":"line\\n\\r\\t\\b\\f\\"\\\\/\\u0001\\u001f","🚀":2,"\ue000":1}',
    );
  });

  it('rejects invalid JCS values including non-finite numbers, undefined, and lone surrogates', () => {
    const invalidInputs: unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined,
      () => {},
      Symbol('x'),
      { a: undefined },
      [undefined],
      '\ud800',
      '\udc00',
      new Date(),
      new Uint8Array([1, 2]),
    ];

    for (const bad of invalidInputs) {
      expect(() => canonicalizeJcs(bad)).toThrowError(InvoiceValidationError);
    }
  });

  it('validates all payload fields strictly', async () => {
    const base = { ...goldenVectors.validVectors[0].rawInput.payload };

    const badCases: Array<[Partial<typeof base>, string]> = [
      [{ network: '' }, 'INVALID_NETWORK'],
      [{ contractId: base.buyer }, 'INVALID_CONTRACT_ID'],
      [{ assetContractId: 'C123' }, 'INVALID_ASSET_CONTRACT_ID'],
      [{ buyer: base.contractId }, 'INVALID_BUYER'],
      [{ recipient: 'Gabc' }, 'INVALID_RECIPIENT'],
      [{ merchantId: base.merchantId.toUpperCase() }, 'INVALID_MERCHANT_ID'],
      [{ amountAtomic: '0' }, 'INVALID_AMOUNT_ATOMIC'],
      [{ amountAtomic: '01' }, 'INVALID_AMOUNT_ATOMIC'],
      [{ amountAtomic: '1'.repeat(39) }, 'INVALID_AMOUNT_ATOMIC'],
      [{ routeVersion: 0 }, 'INVALID_ROUTE_VERSION'],
      [{ routeVersion: 0x1_0000_0000 }, 'INVALID_ROUTE_VERSION'],
      [{ expiresAt: -1 }, 'INVALID_EXPIRES_AT'],
      [{ expiresAt: 1.5 }, 'INVALID_EXPIRES_AT'],
      [{ schema: 'wrong.schema' as typeof INVOICE_DIGEST_SCHEMA }, 'INVALID_SCHEMA'],
    ];

    for (const [override, expectedCode] of badCases) {
      await expect(
        computeInvoiceCommitments({ ...base, ...override }),
      ).rejects.toMatchObject({
        name: 'InvoiceValidationError',
        code: expectedCode,
      });
    }
  });
});
