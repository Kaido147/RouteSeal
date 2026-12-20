import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  STELLAR_TESTNET_PASSPHRASE,
  WALLET_CONNECT_LABEL,
  createWalletAdapter,
} from './lib/wallet';
import {
  distinctRecipient,
  reviewedProposal,
  routeMatches,
  signerMatches,
} from './components/guards';
import { PaymentSteps } from './components/PaymentSteps';
import { Layout } from './components/Layout';
import { HomePage } from './pages/HomePage';
import {
  PayRequestPage,
  evaluatePayRequestSecurity,
  hostedRequestToReviewModel,
  normalizePublicPayRequest,
  syncTransactionNonBlocking,
} from './pages/PayRequestPage';
import {
  ArchivalRestoreBanner,
  SettlementPreSignSummary,
  SyncStatusBanner,
  formatStaleRouteHeadline,
  formatTxStateLabel,
} from './pages/MandatePage';
import { encodePaymentRequestFragment, PAYMENT_REQUEST_SCHEMA } from './lib/request';
import type { RouteSealApiClient } from './lib/api/types';
import type {
  ContractConfig,
  Mandate,
  Merchant,
  PaymentRequestPayload,
  PreSignAuthSummary,
  RouteProposal,
} from './lib/types';
import { DEFAULT_TESTNET_CONFIG } from './lib/config';

const BUYER_G = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const RECIPIENT_G = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';
const ATTACKER_G = 'GCZJM35NKGVK47BB4SPBDV25477PZYIYPVVG453LPYFNXLS3FGHDXOCM';
const MERCHANT_HEX = 'a'.repeat(64);
const KEY_HEX = 'b'.repeat(64);
const DIGEST_HEX = 'c'.repeat(64);

describe('RouteSeal web foundation', () => {
  it('exports the Stellar Testnet network passphrase', () => {
    expect(STELLAR_TESTNET_PASSPHRASE).toBe('Test SDF Network ; September 2015');
  });

  it('exports the DEC-09 wallet adapter and label', () => {
    expect(WALLET_CONNECT_LABEL).toBe('Connect Stellar Wallet (Freighter / Varial)');
    const adapter = createWalletAdapter();
    expect(adapter.label).toBe(WALLET_CONNECT_LABEL);
    expect(adapter.networkPassphrase).toBe('Test SDF Network ; September 2015');
    expect(typeof adapter.init).toBe('function');
    expect(typeof adapter.connect).toBe('function');
    expect(typeof adapter.disconnect).toBe('function');
    expect(typeof adapter.getAddress).toBe('function');
    expect(typeof adapter.signTransaction).toBe('function');
  });
});

describe('Signing guards', () => {
  const merchant = {
    merchantId: MERCHANT_HEX,
    activeRecipient: DEFAULT_TESTNET_CONFIG.allowedAssetIssuer,
    routeVersion: 3,
    status: 'Active',
  } as Merchant;
  it('blocks a stale version even after rotating back to the same account', () => {
    const request = {
      merchantId: merchant.merchantId,
      claimedRecipient: merchant.activeRecipient,
      claimedRouteVersion: 3,
    } as PaymentRequestPayload;
    expect(routeMatches(request, merchant)).toBe(true);
    expect(routeMatches({ ...request, claimedRouteVersion: 1 }, merchant)).toBe(false);
    expect(routeMatches({ ...request, claimedRecipient: 'other' }, merchant)).toBe(false);
    expect(routeMatches(request, { ...merchant, status: 'Revoked' })).toBe(false);
  });
  it('requires resolved matching authority', () => {
    expect(signerMatches('account')).toBe(false);
    expect(signerMatches('account', 'account')).toBe(true);
    expect(signerMatches('changed', 'account')).toBe(false);
  });
  it('binds review to merchant and nonce', () => {
    const proposal = { merchantId: merchant.merchantId, proposalNonce: '15' } as RouteProposal;
    expect(reviewedProposal(merchant.merchantId, merchant, proposal, '15')).toBe(true);
    expect(reviewedProposal('b'.repeat(64), merchant, proposal, '15')).toBe(false);
    expect(reviewedProposal(merchant.merchantId, merchant, proposal, '16')).toBe(false);
  });
  it('only permits a valid distinct demo recipient', () => {
    expect(distinctRecipient(' ' + merchant.activeRecipient + ' ', merchant.activeRecipient)).toBe(
      false,
    );
    expect(distinctRecipient('invalid', merchant.activeRecipient)).toBe(false);
    expect(distinctRecipient(merchant.activeRecipient, 'other')).toBe(true);
  });
});

describe('Payment presentation', () => {
  it('labels the landing receipt as an example and keeps preview controls distinct', () => {
    const html = renderToStaticMarkup(createElement(HomePage, { onNavigate: vi.fn() }));
    expect(html).toContain('Example receipt');
    expect(html).toContain('Example invoice');
    expect(html).toContain('aria-label="Preview screens"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });
  it.each([1, 2] as const)('marks only stage %i as current without claiming success', (step) => {
    const html = renderToStaticMarkup(createElement(PaymentSteps, { step }));
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain('aria-current="step">0' + step);
    expect(html).toContain('0 funds moved');
    expect(html).toContain('Direct wallet transfer');
    expect(html).not.toMatch(/Settled|Paid on Testnet/);
  });
});

describe('H2-B Layout workspace navigation & HomePage CTAs', () => {
  it('renders logged-out public navigation with Sign in button', () => {
    const html = renderToStaticMarkup(
      createElement(Layout, {
        currentRoute: { name: 'home' },
        onNavigate: vi.fn(),
        walletSession: null,
        onConnectWallet: vi.fn(),
        onDisconnectWallet: vi.fn(),
        children: createElement('div', null, 'Public view'),
      }),
    );

    expect(html).toContain('Overview');
    expect(html).toContain('Review request');
    expect(html).toContain('Verify proof');
    expect(html).toContain('Supplier');
    expect(html).toContain('Issuer');
    expect(html).toContain('Sign in');
    expect(html).not.toContain('Sign out');
  });

  it('renders logged-in workspace navigation, account controls, and local preview badge', () => {
    const html = renderToStaticMarkup(
      createElement(Layout, {
        currentRoute: { name: 'app-invoices' },
        onNavigate: vi.fn(),
        walletSession: null,
        onConnectWallet: vi.fn(),
        onDisconnectWallet: vi.fn(),
        authUser: { email: 'owner@northwind.example', name: 'Northwind Owner' },
        onSignOut: vi.fn(),
        isLocalPreview: true,
        children: createElement('div', null, 'Invoices workspace'),
      }),
    );

    expect(html).toContain('Dashboard');
    expect(html).toContain('href="/app/invoices" aria-current="page"');
    expect(html).toContain('Contacts');
    expect(html).toContain('Payments');
    expect(html).toContain('Settings');
    expect(html).toContain('Verify proof');
    expect(html).toContain('Protocol Tools');
    expect(html).toContain('Northwind Owner');
    expect(html).toContain('Local preview');
    expect(html).toContain('Sign out');
    expect(html).toContain('Stellar Testnet');
    expect(html).toContain('Demo issuer attested');
    expect(html).toContain('No funds reserved / Zero Escrow');
  });

  it('renders HomePage business workspace entry CTAs alongside example proof and supplier request', () => {
    const loggedOutHtml = renderToStaticMarkup(createElement(HomePage, { onNavigate: vi.fn() }));
    expect(loggedOutHtml).toContain('Get Started');
    expect(loggedOutHtml).toContain('Open Business Workspace');
    expect(loggedOutHtml).toContain('Inspect example proof');
    expect(loggedOutHtml).toContain('Create payment request');
    expect(loggedOutHtml).toContain('Verify the route.');

    const loggedInHtml = renderToStaticMarkup(
      createElement(HomePage, { onNavigate: vi.fn(), isAuthenticated: true }),
    );
    expect(loggedInHtml).toContain('Open Business Workspace');
    expect(loggedInHtml).toContain('Get Started');
  });
});

describe('H2-B Hosted PayRequestPage security & non-blocking sync', () => {
  const merchant: Merchant = {
    merchantId: MERCHANT_HEX,
    issuer: BUYER_G,
    admin: RECIPIENT_G,
    identityDigest: 'd'.repeat(64),
    activeRecipient: RECIPIENT_G,
    routeVersion: 2,
    status: 'Active',
    createdLedger: 100,
    updatedLedger: 200,
  };
  const contractConfig: ContractConfig = {
    issuer: BUYER_G,
    allowedAsset: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
    schemaVersion: 1,
  };

  it('normalizes snake_case Worker public pay responses and enforces live on-chain recipient verification', () => {
    const normalized = normalizePublicPayRequest({
      request_id: 'req-hosted-001',
      merchant_id_hex: MERCHANT_HEX,
      supplier_business_name: 'Northwind Freight Supply',
      supplier_invoice_id: 'INV-2026-099',
      invoice_key_hex: KEY_HEX,
      invoice_digest_hex: DIGEST_HEX,
      buyer_address: BUYER_G,
      expected_recipient: RECIPIENT_G,
      asset_contract: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
      amount_atomic: '250000000',
      memo: 'Batch 99',
      expires_at: 1893456000,
      status: 'sent',
      mandate_id_hex: null,
    });

    expect(normalized.requestId).toBe('req-hosted-001');
    expect(normalized.supplierBusinessName).toBe('Northwind Freight Supply');
    expect(normalized.expectedRecipient).toBe(RECIPIENT_G);

    const review = hostedRequestToReviewModel(normalized);
    const valid = evaluatePayRequestSecurity({
      review,
      merchant,
      contractConfig,
      commitments: { invoiceKeyHex: KEY_HEX, invoiceDigestHex: DIGEST_HEX },
      allowedAssetContractId: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
      isLocalPreview: false,
    });
    expect(valid.routeVerified).toBe(true);
    expect(valid.recipientTampered).toBe(false);

    // Tampered recipient in hosted API response MUST block approval
    const tampered = evaluatePayRequestSecurity({
      review: { ...review, claimedRecipient: ATTACKER_G },
      merchant,
      contractConfig,
      commitments: { invoiceKeyHex: KEY_HEX, invoiceDigestHex: DIGEST_HEX },
      allowedAssetContractId: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
      isLocalPreview: false,
    });
    expect(tampered.recipientTampered).toBe(true);
    expect(tampered.routeVerified).toBe(false);

    // Revoked merchant MUST block approval
    const revoked = evaluatePayRequestSecurity({
      review,
      merchant: { ...merchant, status: 'Revoked' },
      contractConfig,
      commitments: { invoiceKeyHex: KEY_HEX, invoiceDigestHex: DIGEST_HEX },
      allowedAssetContractId: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
      isLocalPreview: false,
    });
    expect(revoked.isMerchantRevoked).toBe(true);
    expect(revoked.routeVerified).toBe(false);

    // Digest mismatch (e.g. route rotated A->B->A or tampered terms) MUST block approval
    const drifted = evaluatePayRequestSecurity({
      review,
      merchant,
      contractConfig,
      commitments: { invoiceKeyHex: KEY_HEX, invoiceDigestHex: 'f'.repeat(64) },
      allowedAssetContractId: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
      isLocalPreview: false,
    });
    expect(drifted.hostedCommitmentMismatch).toBe(true);
    expect(drifted.routeVerified).toBe(false);
  });

  it('swallows syncTx errors in syncTransactionNonBlocking so confirmed on-chain mandates are never hidden', async () => {
    const failingApi = {
      syncTx: vi.fn().mockRejectedValue(new Error('RPC temporary failure')),
    } as unknown as RouteSealApiClient;

    const result = await syncTransactionNonBlocking(failingApi, {
      txHash: 'e'.repeat(64),
      requestId: 'req-hosted-001',
      action: 'create_mandate',
    });
    expect(result).toBeNull();
    expect(failingApi.syncTx).toHaveBeenCalledWith({
      txHash: 'e'.repeat(64),
      requestId: 'req-hosted-001',
      action: 'create_mandate',
    });
  });

  it('renders Pre-Sign Authorization Summary and Approve Payment Terms wording on PayRequestPage', () => {
    const fragment = `#p=${encodePaymentRequestFragment({
      schema: PAYMENT_REQUEST_SCHEMA,
      merchantId: MERCHANT_HEX,
      supplierInvoiceId: 'INV-2026-001',
      buyer: BUYER_G,
      claimedRecipient: RECIPIENT_G,
      claimedRouteVersion: 1,
      assetContractId: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
      amountAtomic: '250000000',
      expiresAt: 1893456000,
    })}`;
    const html = renderToStaticMarkup(
      createElement(PayRequestPage, {
        requestId: 'req-pre-sign',
        initialFragment: fragment,
        walletSession: null,
        walletAdapter: null,
        onConnectWallet: vi.fn(),
        onNavigate: vi.fn(),
      }),
    );

    expect(html).toContain('Approve Payment Terms');
    expect(html).toContain('Pre-Sign Authorization Summary');
    expect(html).toContain('Zero funds moved or reserved');
    expect(html).toContain('No funds reserved');
  });
});

describe('H2-B MandatePage pre-sign auth summary, archival recovery & sync taxonomy', () => {
  const sampleMandate: Mandate = {
    mandateId: '1'.repeat(64),
    buyer: BUYER_G,
    merchantId: MERCHANT_HEX,
    invoiceKey: KEY_HEX,
    invoiceDigest: DIGEST_HEX,
    asset: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
    amountAtomic: '250000000',
    recipient: RECIPIENT_G,
    routeVersion: 1,
    expiresAt: 1893456000,
    createdLedger: 1000,
    createdAt: 1700000000,
    status: 'Active',
    settledLedger: null,
    settledAt: null,
  };

  it('renders SettlementPreSignSummary with exact buyer, recipient, amountAtomic, assetContractId, and Transfers tokens now', () => {
    const summary: PreSignAuthSummary = {
      method: 'settle_mandate',
      contractId: DEFAULT_TESTNET_CONFIG.contractId,
      signer: BUYER_G,
      movesFunds: true,
      disclosure: 'Transfers tokens now',
      subInvocationCount: 1,
      tokenTransfer: {
        assetContractId: DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
        from: BUYER_G,
        to: RECIPIENT_G,
        amountAtomic: '250000000',
      },
    };
    const html = renderToStaticMarkup(
      createElement(SettlementPreSignSummary, {
        mandate: sampleMandate,
        summary,
      }),
    );

    expect(html).toContain('Pre-Sign Authorization Summary');
    expect(html).toContain('Transfers tokens now');
    expect(html).toContain(BUYER_G);
    expect(html).toContain(RECIPIENT_G);
    expect(html).toContain('250000000 atomic');
    expect(html).toContain(DEFAULT_TESTNET_CONFIG.allowedAssetContractId);
  });

  it('renders ArchivalRestoreBanner with RestoreFootprintOp recovery CTA', () => {
    const html = renderToStaticMarkup(
      createElement(ArchivalRestoreBanner, {
        detail: {
          method: 'settle_mandate',
          minResourceFee: '42000',
          message: 'Archived Stellar Testnet persistent ledger entries require restoration.',
        },
        walletConnected: true,
        restoring: false,
        onRestore: vi.fn(),
      }),
    );

    expect(html).toContain('Restore Archived Entry (RestoreFootprintOp)');
    expect(html).toContain('42000');
    expect(html).toContain('Zero funds moved');
  });

  it('formats stale payout route transition v1 → v2 and all 4 HACK-05 sync states', () => {
    const staleHeadline = formatStaleRouteHeadline(sampleMandate, {
      merchantId: MERCHANT_HEX,
      issuer: BUYER_G,
      admin: RECIPIENT_G,
      identityDigest: 'd'.repeat(64),
      activeRecipient: ATTACKER_G,
      routeVersion: 2,
      status: 'Active',
      createdLedger: 100,
      updatedLedger: 200,
    });
    expect(staleHeadline).toContain('Outdated Payout Account (v1 → v2)');

    expect(formatTxStateLabel('submitted')).toBe('Submitted');
    expect(formatTxStateLabel('pending_confirmation')).toBe('Pending Confirmation');
    expect(formatTxStateLabel('verified_settlement')).toBe('Verified Settlement');
    expect(formatTxStateLabel('unknown')).toBe('Unknown');

    const syncHtml = renderToStaticMarkup(
      createElement(SyncStatusBanner, {
        status: {
          txState: 'verified_settlement',
          settledLedger: 6326872,
          invoiceUpdated: true,
          note: 'Verified from Stellar Testnet RPC.',
        },
      }),
    );
    expect(syncHtml).toContain('Verified Settlement');
    expect(syncHtml).toContain('Ledger #6326872');
  });
});
