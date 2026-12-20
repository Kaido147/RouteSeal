import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeInvoiceCommitments,
  InvoiceCanonicalError,
  normalizeSupplierInvoiceId,
} from './canonical.ts';

const currentDir = dirname(fileURLToPath(import.meta.url));
const vectorsPath = resolve(currentDir, '../../../test-vectors/invoice-digest-v1.json');
const vectorsFile = JSON.parse(readFileSync(vectorsPath, 'utf8')) as {
  validVectors: Array<{
    id: string;
    rawInput: {
      supplierInvoiceIdRaw: string;
      normalizedSupplierInvoiceId: string;
      payload: {
        amountAtomic: string;
        assetContractId: string;
        buyer: string;
        contractId: string;
        expiresAt: number;
        merchantId: string;
        network: string;
        recipient: string;
        routeVersion: number;
        schema: string;
        supplierInvoiceId: string;
      };
    };
    expectedCanonicalJcsUtf8: string;
    expectedInvoiceKeyPreimageHex: string;
    expectedInvoiceKeyHex: string;
    expectedInvoiceDigestHex: string;
  }>;
  invalidSupplierInvoiceIdVectors: Array<{
    id: string;
    supplierInvoiceIdRaw: string;
    expectedErrorCode: string;
  }>;
  schemaValidationVectors: Array<{
    id: string;
    payload: Record<string, unknown>;
    expectValid: boolean;
    expectedErrorCode?: string;
    expectedCanonicalJcsUtf8?: string;
    expectedInvoiceDigestHex?: string;
  }>;
};

describe('api/src/invoice/canonical — cross-language test-vectors/invoice-digest-v1.json', () => {
  for (const vec of vectorsFile.validVectors) {
    it(`matches valid vector ${vec.id}`, async () => {
      const normalized = normalizeSupplierInvoiceId(vec.rawInput.supplierInvoiceIdRaw);
      expect(normalized).toBe(vec.rawInput.normalizedSupplierInvoiceId);

      const commitments = await computeInvoiceCommitments({
        ...vec.rawInput.payload,
        supplierInvoiceId: vec.rawInput.supplierInvoiceIdRaw,
      });

      expect(commitments.normalizedSupplierInvoiceId).toBe(
        vec.rawInput.normalizedSupplierInvoiceId,
      );
      expect(commitments.canonicalJcsUtf8).toBe(vec.expectedCanonicalJcsUtf8);
      expect(commitments.invoiceKeyPreimageHex).toBe(vec.expectedInvoiceKeyPreimageHex);
      expect(commitments.invoiceKeyHex).toBe(vec.expectedInvoiceKeyHex);
      expect(commitments.invoiceDigestHex).toBe(vec.expectedInvoiceDigestHex);
    });
  }

  for (const inv of vectorsFile.invalidSupplierInvoiceIdVectors) {
    it(`rejects invalid supplierInvoiceId vector ${inv.id}`, () => {
      try {
        normalizeSupplierInvoiceId(inv.supplierInvoiceIdRaw);
        expect.unreachable(`Expected ${inv.expectedErrorCode}`);
      } catch (err) {
        expect(err).toBeInstanceOf(InvoiceCanonicalError);
        expect((err as InvoiceCanonicalError).code).toBe(inv.expectedErrorCode);
      }
    });
  }

  for (const sv of vectorsFile.schemaValidationVectors) {
    it(`validates schema vector ${sv.id}`, async () => {
      const payload = sv.payload as unknown as Parameters<typeof computeInvoiceCommitments>[0];
      if (sv.expectValid) {
        const res = await computeInvoiceCommitments(payload);
        expect(res.canonicalJcsUtf8).toBe(sv.expectedCanonicalJcsUtf8);
        expect(res.invoiceDigestHex).toBe(sv.expectedInvoiceDigestHex);
      } else {
        await expect(computeInvoiceCommitments(payload)).rejects.toMatchObject({
          code: sv.expectedErrorCode,
        });
      }
    });
  }
});
