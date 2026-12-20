import { Hono } from 'hono';
import { StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';
import {
  optionalNeonAuth,
  requireNeonAuth,
  type AuthVariables,
  type JwtVerificationKey,
} from './auth/jwt.ts';
import {
  createDefaultRpcClient,
  refreshOwnerPayments,
  SyncError,
  syncTransactionByHash,
  type StellarSyncRpcClient,
} from './chain/sync.ts';
import type { ApiConfig } from './config.ts';
import type { DataStore } from './db/types.ts';
import { computeInvoiceCommitments, InvoiceCanonicalError } from './invoice/canonical.ts';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const AMOUNT_ATOMIC_RE = /^[1-9][0-9]{0,37}$/;
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{22,128}$/;
const MAX_I64 = 9_223_372_036_854_775_807n;

const validAccountAddressSchema = z
  .string()
  .trim()
  .refine((v) => StrKey.isValidEd25519PublicKey(v), {
    message: 'Must be a valid Stellar Ed25519 public key (G...).',
  });

const optionalAccountAddressSchema = z
  .union([validAccountAddressSchema, z.null()])
  .optional();

const hex64Schema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(HEX_64_RE, 'Must be a 64-character lowercase hexadecimal string.');

const optionalHex64Schema = z.union([hex64Schema, z.null()]).optional();

const amountAtomicSchema = z
  .string()
  .trim()
  .regex(AMOUNT_ATOMIC_RE, 'amountAtomic must be a positive base-10 integer string.')
  .refine((v) => BigInt(v) <= MAX_I64, {
    message: 'amountAtomic exceeds Classic SAC i64::MAX limit.',
  });

const upsertProfileSchema = z.object({
  businessName: z.string().trim().min(1).max(160),
  displayEmail: z.union([z.string().trim().email().max(254), z.null()]).optional(),
  linkedWalletAddress: optionalAccountAddressSchema,
  merchantIdHex: optionalHex64Schema,
});

const createContactSchema = z.object({
  kind: z.enum(['supplier', 'buyer']),
  displayName: z.string().trim().min(1).max(160),
  email: z.union([z.string().trim().email().max(254), z.null()]).optional(),
  walletAddress: optionalAccountAddressSchema,
  merchantIdHex: optionalHex64Schema,
  notes: z.union([z.string().max(2000), z.null()]).optional(),
});

const updateContactSchema = z
  .object({
    kind: z.enum(['supplier', 'buyer']).optional(),
    displayName: z.string().trim().min(1).max(160).optional(),
    email: z.union([z.string().trim().email().max(254), z.null()]).optional(),
    walletAddress: optionalAccountAddressSchema,
    merchantIdHex: optionalHex64Schema,
    notes: z.union([z.string().max(2000), z.null()]).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update.',
  });

const createInvoiceSchema = z.object({
  contactId: z.union([z.string().regex(UUID_RE, 'Invalid UUID'), z.null()]).optional(),
  merchantIdHex: hex64Schema,
  supplierBusinessName: z.string().trim().min(1).max(160).optional(),
  supplierInvoiceId: z.string().min(1).max(256),
  buyerAddress: validAccountAddressSchema,
  expectedRecipient: validAccountAddressSchema,
  routeVersion: z.number().int().min(1).max(0xffffffff).default(1),
  amountAtomic: amountAtomicSchema,
  memo: z.union([z.string().max(500), z.null()]).optional(),
  internalNotes: z.union([z.string().max(2000), z.null()]).optional(),
  expiresAt: z.number().int().positive(),
  status: z.enum(['draft', 'sent']).default('draft'),
});

// Note: `settled` is intentionally EXCLUDED from manual PATCH updates.
// Only RPC-verified `POST /api/sync/tx` or `POST /api/sync/refresh` can mark an invoice settled.
const updateInvoiceSchema = z
  .object({
    contactId: z.union([z.string().regex(UUID_RE, 'Invalid UUID'), z.null()]).optional(),
    supplierBusinessName: z.string().trim().min(1).max(160).optional(),
    supplierInvoiceId: z.string().min(1).max(256).optional(),
    buyerAddress: validAccountAddressSchema.optional(),
    expectedRecipient: validAccountAddressSchema.optional(),
    routeVersion: z.number().int().min(1).max(0xffffffff).optional(),
    amountAtomic: amountAtomicSchema.optional(),
    memo: z.union([z.string().max(500), z.null()]).optional(),
    internalNotes: z.union([z.string().max(2000), z.null()]).optional(),
    expiresAt: z.number().int().positive().optional(),
    status: z.enum(['draft', 'sent', 'outdated_route', 'expired', 'cancelled']).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update.',
  });

// Explicitly strips any caller-supplied status/amount/recipient claims (`HACK-04`).
const syncTxBodySchema = z.object({
  txHash: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i, 'txHash must be a 64-character hex string.'),
  requestId: z.string().trim().regex(REQUEST_ID_RE).optional(),
  action: z.string().trim().min(1).max(64).optional(),
  expired: z.boolean().optional(),
});

const syncRefreshBodySchema = z
  .object({
    cursor: z.string().trim().min(1).max(256).optional(),
  })
  .optional();

function generateOpaqueRequestId(): string {
  // 24 random bytes = 192 bits of entropy (>= 128-bit requirement in HACK-04)
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

function formatZodIssues(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
}

function scrubSensitiveText(raw: string): string {
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]')
    .replace(/\bS[A-Z2-7]{55}\b/g, '[redacted-secret-key]')
    .slice(0, 300);
}

export function extractSafeErrorDiagnostics(
  err: unknown,
  meta: { path: string; method: string; requestId: string },
): Record<string, unknown> {
  const rec =
    typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const readStr = (key: string): string | undefined => {
    const v = rec[key];
    return typeof v === 'string' && v.trim().length > 0
      ? scrubSensitiveText(v.trim())
      : undefined;
  };

  return {
    requestId: meta.requestId,
    path: meta.path,
    method: meta.method,
    name: err instanceof Error ? err.name : typeof err,
    pgCode: readStr('code'),
    pgSeverity: readStr('severity'),
    pgDetail: readStr('detail'),
    pgHint: readStr('hint'),
    pgTable: readStr('table'),
    pgColumn: readStr('column'),
    pgConstraint: readStr('constraint'),
    message:
      err instanceof Error && err.message
        ? scrubSensitiveText(err.message)
        : undefined,
  };
}

export interface CreateApiAppDeps {
  config: ApiConfig;
  store: DataStore;
  rpcClient?: StellarSyncRpcClient;
  /** Optional injected Ed25519 verification key / JWKS resolver for deterministic unit tests. */
  verificationKey?: JwtVerificationKey;
}

export function createApiApp(deps: CreateApiAppDeps): Hono<{ Variables: AuthVariables }> {
  const { config, store } = deps;
  const rpcClient = deps.rpcClient ?? createDefaultRpcClient(config);

  const authOptions = {
    jwksUrl: config.neonAuthJwksUrl,
    issuer: config.neonAuthIssuer,
    verificationKey: deps.verificationKey,
  };

  const requireAuth = requireNeonAuth(authOptions);
  const optionalAuth = optionalNeonAuth(authOptions);

  const app = new Hono<{ Variables: AuthVariables }>();

  app.onError((err, c) => {
    if (err instanceof SyncError) {
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
          },
        },
        err.statusCode,
      );
    }
    if (err instanceof InvoiceCanonicalError) {
      return c.json(
        {
          error: {
            code: err.code,
            field: err.field ?? null,
            message: err.message,
          },
        },
        400,
      );
    }
    const requestId = c.req.header('cf-ray') ?? globalThis.crypto.randomUUID();
    const diagnostics = extractSafeErrorDiagnostics(err, {
      path: c.req.path,
      method: c.req.method,
      requestId,
    });
    console.error('[api:error]', diagnostics);
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'An unexpected server error occurred.',
          requestId,
        },
      },
      500,
    );
  });

  // -------------------------------------------------------------------------
  // GET /api/health (Public, non-secret service metadata)
  // -------------------------------------------------------------------------
  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      status: 'ok',
      service: 'routeseal-api',
      timestamp: new Date().toISOString(),
      testnetOnly: true,
      networkPassphrase: config.stellarNetworkPassphrase,
      contractId: config.routesealContractId,
      allowedAssetContractId: config.allowedAssetContractId,
      authoritative: false,
      disclosures: [
        'Stellar Testnet only',
        'Demo issuer attested',
        'No funds reserved',
        'Non-authoritative workspace cache — on-chain RouteSealContract v1 is sole authority',
      ],
    });
  });

  // -------------------------------------------------------------------------
  // Profile (Four-Layer Identity Separation — HACK-03)
  // -------------------------------------------------------------------------
  app.get('/api/profile', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const profile = await store.getProfile(authUser.userId);
    return c.json({
      profile,
      identityLayers: {
        websiteBusinessProfile: profile ? profile.businessName : null,
        linkedWalletAddress: profile?.linkedWalletAddress ?? null,
        attestedOnChainMerchantId: profile?.merchantIdHex ?? null,
        notice:
          'Creating a website profile or linking a wallet never grants on-chain merchant attestation. Merchant status is verified solely from RouteSealContract on Stellar Testnet (Demo issuer attested).',
      },
    });
  });

  app.put('/api/profile', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const body = await parseJsonBody(c.req.raw);
    const parsed = upsertProfileSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: formatZodIssues(parsed.error) } },
        400,
      );
    }

    const profile = await store.upsertProfile(authUser.userId, parsed.data);
    return c.json({
      profile,
      identityLayers: {
        websiteBusinessProfile: profile.businessName,
        linkedWalletAddress: profile.linkedWalletAddress,
        attestedOnChainMerchantId: profile.merchantIdHex,
        notice:
          'Profile saved off-chain. On-chain merchant attestation requires Demo Issuer propose_merchant + Merchant Admin accept_merchant on Stellar Testnet.',
      },
    });
  });

  // -------------------------------------------------------------------------
  // Contacts (Owner-private under FORCE RLS)
  // -------------------------------------------------------------------------
  app.get('/api/contacts', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const kindParam = c.req.query('kind');
    const search = c.req.query('search') ?? c.req.query('q');

    if (kindParam && kindParam !== 'supplier' && kindParam !== 'buyer') {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'kind must be "supplier" or "buyer".' } },
        400,
      );
    }

    const contacts = await store.listContacts(authUser.userId, {
      kind: kindParam as 'supplier' | 'buyer' | undefined,
      search: search ?? undefined,
    });
    return c.json({ contacts });
  });

  app.post('/api/contacts', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const body = await parseJsonBody(c.req.raw);
    const parsed = createContactSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: formatZodIssues(parsed.error) } },
        400,
      );
    }

    const contact = await store.createContact(authUser.userId, parsed.data);
    return c.json({ contact }, 201);
  });

  app.patch('/api/contacts/:id', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) {
      return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid contact ID.' } }, 400);
    }

    const body = await parseJsonBody(c.req.raw);
    const parsed = updateContactSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: formatZodIssues(parsed.error) } },
        400,
      );
    }

    const contact = await store.updateContact(authUser.userId, id, parsed.data);
    if (!contact) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Contact not found.' } }, 404);
    }
    return c.json({ contact });
  });

  app.delete('/api/contacts/:id', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) {
      return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid contact ID.' } }, 400);
    }

    const deleted = await store.deleteContact(authUser.userId, id);
    if (!deleted) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Contact not found.' } }, 404);
    }
    return c.json({ deleted: true, id });
  });

  // -------------------------------------------------------------------------
  // Invoices (Owner-private under FORCE RLS; canonical RFC 8785 JCS hashing)
  // -------------------------------------------------------------------------
  app.get('/api/invoices', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const statusParam = c.req.query('status');
    const search = c.req.query('search') ?? c.req.query('q');
    const validStatuses = new Set([
      'draft',
      'sent',
      'approved',
      'settled',
      'outdated_route',
      'expired',
      'cancelled',
    ]);
    if (statusParam && !validStatuses.has(statusParam)) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid invoice status filter.' } },
        400,
      );
    }

    const invoices = await store.listInvoices(authUser.userId, {
      status: statusParam as
        | 'draft'
        | 'sent'
        | 'approved'
        | 'settled'
        | 'outdated_route'
        | 'expired'
        | 'cancelled'
        | undefined,
      search: search ?? undefined,
    });
    return c.json({ invoices });
  });

  app.post('/api/invoices', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const body = await parseJsonBody(c.req.raw);
    const parsed = createInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: formatZodIssues(parsed.error) } },
        400,
      );
    }

    const data = parsed.data;
    let supplierBusinessName = data.supplierBusinessName;
    if (!supplierBusinessName) {
      const profile = await store.getProfile(authUser.userId);
      supplierBusinessName = profile?.businessName ?? 'Unconfigured Workspace Business';
    }

    if (data.contactId) {
      const contact = await store.getContact(authUser.userId, data.contactId);
      if (!contact) {
        return c.json(
          { error: { code: 'NOT_FOUND', message: 'Referenced contact not found.' } },
          404,
        );
      }
    }

    const commitments = await computeInvoiceCommitments({
      network: config.stellarNetworkPassphrase,
      contractId: config.routesealContractId,
      assetContractId: config.allowedAssetContractId,
      buyer: data.buyerAddress,
      recipient: data.expectedRecipient,
      merchantId: data.merchantIdHex,
      supplierInvoiceId: data.supplierInvoiceId,
      amountAtomic: data.amountAtomic,
      routeVersion: data.routeVersion,
      expiresAt: data.expiresAt,
    });

    const invoice = await store.createInvoice(authUser.userId, {
      requestId: generateOpaqueRequestId(),
      contactId: data.contactId ?? null,
      merchantIdHex: data.merchantIdHex,
      supplierBusinessName,
      supplierInvoiceId: data.supplierInvoiceId,
      normalizedInvoiceId: commitments.normalizedSupplierInvoiceId,
      invoiceKeyHex: commitments.invoiceKeyHex,
      invoiceDigestHex: commitments.invoiceDigestHex,
      buyerAddress: data.buyerAddress,
      expectedRecipient: data.expectedRecipient,
      routeVersion: data.routeVersion,
      assetContract: config.allowedAssetContractId,
      amountAtomic: data.amountAtomic,
      memo: data.memo ?? null,
      internalNotes: data.internalNotes ?? null,
      expiresAt: data.expiresAt,
      status: data.status,
    });

    return c.json({ invoice }, 201);
  });

  app.get('/api/invoices/:id', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) {
      return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid invoice ID.' } }, 400);
    }

    const invoice = await store.getInvoice(authUser.userId, id);
    if (!invoice) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Invoice not found.' } }, 404);
    }
    return c.json({ invoice });
  });

  app.patch('/api/invoices/:id', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) {
      return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid invoice ID.' } }, 400);
    }

    const existing = await store.getInvoice(authUser.userId, id);
    if (!existing) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Invoice not found.' } }, 404);
    }

    const body = await parseJsonBody(c.req.raw);
    const parsed = updateInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: formatZodIssues(parsed.error) } },
        400,
      );
    }

    const patch = parsed.data;
    const commercialTermChanged =
      patch.supplierInvoiceId !== undefined ||
      patch.buyerAddress !== undefined ||
      patch.expectedRecipient !== undefined ||
      patch.routeVersion !== undefined ||
      patch.amountAtomic !== undefined ||
      patch.expiresAt !== undefined;

    if (commercialTermChanged && existing.status !== 'draft') {
      return c.json(
        {
          error: {
            code: 'INVOICE_LOCKED',
            message: 'Commercial terms can only be modified while an invoice is in draft status.',
          },
        },
        409,
      );
    }

    if (existing.status === 'settled' && patch.status) {
      return c.json(
        {
          error: {
            code: 'INVOICE_SETTLED',
            message: 'Settled invoices cannot change status off-chain.',
          },
        },
        409,
      );
    }

    if (patch.contactId) {
      const contact = await store.getContact(authUser.userId, patch.contactId);
      if (!contact) {
        return c.json(
          { error: { code: 'NOT_FOUND', message: 'Referenced contact not found.' } },
          404,
        );
      }
    }

    let recomputedFields: {
      normalizedInvoiceId?: string;
      invoiceKeyHex?: string;
      invoiceDigestHex?: string;
    } = {};

    if (commercialTermChanged) {
      const commitments = await computeInvoiceCommitments({
        network: config.stellarNetworkPassphrase,
        contractId: config.routesealContractId,
        assetContractId: existing.assetContract,
        buyer: patch.buyerAddress ?? existing.buyerAddress,
        recipient: patch.expectedRecipient ?? existing.expectedRecipient,
        merchantId: existing.merchantIdHex,
        supplierInvoiceId: patch.supplierInvoiceId ?? existing.supplierInvoiceId,
        amountAtomic: patch.amountAtomic ?? existing.amountAtomic,
        routeVersion: patch.routeVersion ?? existing.routeVersion,
        expiresAt: patch.expiresAt ?? existing.expiresAt,
      });
      recomputedFields = {
        normalizedInvoiceId: commitments.normalizedSupplierInvoiceId,
        invoiceKeyHex: commitments.invoiceKeyHex,
        invoiceDigestHex: commitments.invoiceDigestHex,
      };
    }

    const updated = await store.updateInvoice(authUser.userId, id, {
      ...patch,
      ...recomputedFields,
    });
    if (!updated) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Invoice not found.' } }, 404);
    }
    return c.json({ invoice: updated });
  });

  app.delete('/api/invoices/:id', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) {
      return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid invoice ID.' } }, 400);
    }

    const outcome = await store.deleteDraftInvoice(authUser.userId, id);
    if (outcome === 'not_found') {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Invoice not found.' } }, 404);
    }
    if (outcome === 'not_draft') {
      return c.json(
        {
          error: {
            code: 'NON_DRAFT_DELETE_FORBIDDEN',
            message: 'Only draft invoices can be deleted.',
          },
        },
        409,
      );
    }
    return c.json({ deleted: true, id });
  });

  // -------------------------------------------------------------------------
  // Public Payment Request (`GET /api/public/pay/:requestId`) — Exact 14 fields (`HACK-04`)
  // -------------------------------------------------------------------------
  app.get('/api/public/pay/:requestId', async (c) => {
    const requestId = c.req.param('requestId');
    if (!REQUEST_ID_RE.test(requestId)) {
      return c.json(
        { error: { code: 'NOT_FOUND', message: 'Payment request not found.' } },
        404,
      );
    }

    const paymentRequest = await store.getPublicPaymentRequest(requestId);
    if (!paymentRequest) {
      return c.json(
        { error: { code: 'NOT_FOUND', message: 'Payment request not found.' } },
        404,
      );
    }

    // Return ONLY the exact 14 approved public fields (zero private fields)
    return c.json({
      request_id: paymentRequest.request_id,
      merchant_id_hex: paymentRequest.merchant_id_hex,
      supplier_business_name: paymentRequest.supplier_business_name,
      supplier_invoice_id: paymentRequest.supplier_invoice_id,
      invoice_key_hex: paymentRequest.invoice_key_hex,
      invoice_digest_hex: paymentRequest.invoice_digest_hex,
      buyer_address: paymentRequest.buyer_address,
      expected_recipient: paymentRequest.expected_recipient,
      asset_contract: paymentRequest.asset_contract,
      amount_atomic: paymentRequest.amount_atomic,
      memo: paymentRequest.memo,
      expires_at: paymentRequest.expires_at,
      status: paymentRequest.status,
      mandate_id_hex: paymentRequest.mandate_id_hex,
    });
  });

  // -------------------------------------------------------------------------
  // Payments & Dashboard (Owner-scoped)
  // -------------------------------------------------------------------------
  app.get('/api/payments', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const txStateParam = c.req.query('txState') ?? c.req.query('status');
    const search = c.req.query('search') ?? c.req.query('q');
    const from = c.req.query('from');
    const to = c.req.query('to');
    const validTxStates = new Set([
      'submitted',
      'pending_confirmation',
      'verified_settlement',
      'unknown',
    ]);
    if (txStateParam && !validTxStates.has(txStateParam)) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid txState filter.' } },
        400,
      );
    }

    const [payments, profile] = await Promise.all([
      store.listOwnerPayments(authUser.userId, {
        txState: txStateParam as
          | 'submitted'
          | 'pending_confirmation'
          | 'verified_settlement'
          | 'unknown'
          | undefined,
        search: search ?? undefined,
        from: from ?? undefined,
        to: to ?? undefined,
      }),
      store.getProfile(authUser.userId),
    ]);

    const rpcRetentionNotice =
      'Workspace payment history is a non-authoritative cache synced on demand within Stellar Testnet RPC ~7-day retention. Verify individual receipts independently at /verify/:mandateId.';

    return c.json({
      payments,
      lastSyncedLedger: profile?.lastSyncedLedger ?? null,
      gapDetected: false,
      rpcRetentionNotice,
      retentionNotice: rpcRetentionNotice,
    });
  });

  app.get('/api/dashboard', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const summary = await store.getDashboardSummary(authUser.userId);
    return c.json({ summary });
  });

  // -------------------------------------------------------------------------
  // Anti-Spoofing Sync (`POST /api/sync/tx` & `POST /api/sync/refresh`)
  // -------------------------------------------------------------------------
  app.post('/api/sync/tx', optionalAuth, async (c) => {
    const authUser = c.get('authUser');
    const body = await parseJsonBody(c.req.raw);
    const parsed = syncTxBodySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: formatZodIssues(parsed.error) } },
        400,
      );
    }

    // Anonymous guest sync MUST target a specific public payment requestId (`HACK-04`)
    if (!authUser && !parsed.data.requestId) {
      return c.json(
        {
          error: {
            code: 'UNAUTHORIZED',
            message:
              'Unauthenticated sync requires a target payment requestId (/pay/:requestId).',
          },
        },
        401,
      );
    }

    const result = await syncTransactionByHash({
      txHash: parsed.data.txHash,
      requestId: parsed.data.requestId ?? null,
      ownerUserId: authUser?.userId ?? null,
      action: parsed.data.action,
      expired: parsed.data.expired,
      config,
      rpcClient,
      store,
    });

    return c.json(result);
  });

  app.post('/api/sync/refresh', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const rawBody = await parseJsonBody(c.req.raw);
    const parsed = syncRefreshBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: formatZodIssues(parsed.error) } },
        400,
      );
    }

    const result = await refreshOwnerPayments({
      ownerUserId: authUser.userId,
      cursor: parsed.data?.cursor ?? null,
      config,
      rpcClient,
      store,
    });

    return c.json(result);
  });

  app.all('/api/*', (c) => {
    return c.json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } }, 404);
  });

  return app;
}
