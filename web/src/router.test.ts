import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.tsx';
import { ErrorAlert } from './components/ErrorAlert.tsx';
import { Layout } from './components/Layout.tsx';
import { StatusBadge, type BadgeStatus } from './components/StatusBadge.tsx';
import { parseExtendedRoute, parseRoute } from './lib/router.ts';
import { encodePaymentRequestFragment, PAYMENT_REQUEST_SCHEMA } from './lib/request/index.ts';
import { createAuthClient } from './lib/auth/index.ts';
import { AuthPage } from './pages/AuthPage.tsx';
import { WALLET_CONNECT_LABEL } from './lib/wallet/index.ts';
import { IssuerPage } from './pages/IssuerPage.tsx';
import { MandatePage } from './pages/MandatePage.tsx';
import { PayRequestPage } from './pages/PayRequestPage.tsx';
import { SupplierPage } from './pages/SupplierPage.tsx';
import { AddressChip } from './components/AddressChip';
import { Button } from './components/Button';
import { WalletPanel } from './components/WalletPanel';
import type { VerificationResult } from './lib/types';
import { VerifyPage, ProofReceipt } from './pages/VerifyPage.tsx';
import { DEMO_VERIFIED_MANDATE_ID } from './lib/verifier/index.ts';

const TEST_G_BUYER = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const TEST_G_RECIPIENT = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';
const TEST_CONTRACT = 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ';
const TEST_MERCHANT_ID = 'a'.repeat(64);

describe('RouteSeal router.parseRoute', () => {
  it('parses root, issuer, and supplier routes', () => {
    expect(parseRoute('/')).toEqual({ name: 'home' });
    expect(parseRoute('/issuer')).toEqual({ name: 'issuer' });
    expect(parseRoute('/issuer/')).toEqual({ name: 'issuer' });
    expect(parseRoute('/supplier')).toEqual({ name: 'supplier' });
  });

  it('preserves #p=... fragment on /pay/:requestId', () => {
    const route = parseRoute('/pay/req-42#p=eyJzY2hlbWEiOiJ0ZXN0In0');
    expect(route).toEqual({
      name: 'pay',
      requestId: 'req-42',
      fragment: '#p=eyJzY2hlbWEiOiJ0ZXN0In0',
    });
  });

  it('parses /mandates and /mandates/:id', () => {
    expect(parseRoute('/mandates')).toEqual({ name: 'mandates', mandateId: '' });
    expect(parseRoute(`/mandates/${DEMO_VERIFIED_MANDATE_ID}`)).toEqual({
      name: 'mandates',
      mandateId: DEMO_VERIFIED_MANDATE_ID,
    });
  });

  it('parses /verify and /verify/:id?tx=...&invoiceId=...', () => {
    expect(parseRoute('/verify')).toEqual({
      name: 'verify',
      mandateId: '',
      txHash: null,
      invoiceId: null,
    });

    const tx = '9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6';
    const route = parseRoute(`/verify/${DEMO_VERIFIED_MANDATE_ID}?tx=${tx}&invoiceId=INV-2026-001`);
    expect(route).toEqual({
      name: 'verify',
      mandateId: DEMO_VERIFIED_MANDATE_ID,
      txHash: tx,
      invoiceId: 'INV-2026-001',
    });
  });

  it('returns not-found for unknown paths', () => {
    expect(parseRoute('/unknown/path')).toEqual({
      name: 'not-found',
      pathname: '/unknown/path',
    });
  });
});

describe('RouteSeal SSR / Component Render Smoke Tests', () => {
  it('renders Layout with mandatory Testnet, Demo Issuer, No Escrow, and RSDEMO disclosures', () => {
    const html = renderToStaticMarkup(
      createElement(Layout, {
        currentRoute: { name: 'home' },
        onNavigate: vi.fn(),
        walletSession: null,
        onConnectWallet: vi.fn(),
        onDisconnectWallet: vi.fn(),
        roleWarning: {
          expectedRole: 'Demo Issuer',
          expectedAddress: TEST_G_BUYER,
          connectedAddress: TEST_G_RECIPIENT,
        },
        children: createElement('div', null, 'Child Content'),
      }),
    );

    expect(html).toContain('Stellar Testnet');
    expect(html).toContain('Demo issuer attested');
    expect(html).toContain('No funds reserved / Zero Escrow');
    expect(html).toContain('RSDEMO (Demo Token — Not USDC)');
    expect(html).toContain(WALLET_CONNECT_LABEL);
    expect(html).toContain('Role Signer Mismatch');
    expect(html).toContain('Child Content');
  });

  it('renders ErrorAlert and all StatusBadge variants', () => {
    const errHtml = renderToStaticMarkup(
      createElement(ErrorAlert, {
        error: {
          layer: 'contract-error',
          prdCode: 'ERR_ROUTE_UNAUTHORIZED',
          contractErrorCode: 6,
          title: 'Unauthorized Receiving Route',
          message: 'Receiving address is not authorized for this supplier.',
          recommendedAction: 'Compare against on-chain active recipient.',
          technicalDetails: 'Error(Contract, #6)',
        },
      }),
    );
    expect(errHtml).toContain('ERR_ROUTE_UNAUTHORIZED (#6)');
    expect(errHtml).toContain('Unauthorized Receiving Route');
    expect(errHtml).toContain('Error(Contract, #6)');

    const statuses: BadgeStatus[] = [
      'Active',
      'Stale',
      'Blocked',
      'Expired',
      'Settled',
      'Cancelled',
      'Revoked',
    ];
    for (const status of statuses) {
      const badgeHtml = renderToStaticMarkup(createElement(StatusBadge, { status }));
      expect(badgeHtml).toContain(status);
    }
  });

  it('renders App across all primary routes', () => {
    const homeHtml = renderToStaticMarkup(createElement(App, { initialPath: '/' }));
    expect(homeHtml).toContain('Verify the route.');
    expect(homeHtml).toContain('CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T');
    expect(homeHtml).toContain(`href="/verify/${DEMO_VERIFIED_MANDATE_ID}"`);
    expect(homeHtml).toContain('Approve the terms.');
    expect(homeHtml).toContain('Prove the payment.');

    const verifyHtml = renderToStaticMarkup(
      createElement(App, { initialPath: `/verify/${DEMO_VERIFIED_MANDATE_ID}` }),
    );
    expect(verifyHtml).toContain('Walletless verification');
    expect(verifyHtml).not.toContain(WALLET_CONNECT_LABEL);
  });

  it('renders VerifyPage, IssuerPage, SupplierPage, PayRequestPage, and MandatePage', () => {
    const verifyHtml = renderToStaticMarkup(
      createElement(VerifyPage, {
        initialMandateId: DEMO_VERIFIED_MANDATE_ID,
        onNavigate: vi.fn(),
      }),
    );
    expect(verifyHtml).toContain('RouteSeal Proof Verifier');

    const issuerHtml = renderToStaticMarkup(
      createElement(IssuerPage, {
        walletSession: null,
        walletAdapter: null,
        onConnectWallet: vi.fn(),
      }),
    );
    expect(issuerHtml).toContain('Demo issuer workspace');
    expect(issuerHtml).toContain('Propose merchant');
    expect(issuerHtml).toContain('Approve route');
    expect(issuerHtml).toContain('Revoke supplier');

    const supplierHtml = renderToStaticMarkup(
      createElement(SupplierPage, {
        walletSession: null,
        walletAdapter: null,
        onConnectWallet: vi.fn(),
        onNavigate: vi.fn(),
      }),
    );
    expect(supplierHtml).toContain('Supplier workspace');
    expect(supplierHtml).toContain('Load merchant');

    const fragment = `#p=${encodePaymentRequestFragment({
      schema: PAYMENT_REQUEST_SCHEMA,
      merchantId: TEST_MERCHANT_ID,
      supplierInvoiceId: 'INV-2026-001',
      buyer: TEST_G_BUYER,
      claimedRecipient: TEST_G_RECIPIENT,
      claimedRouteVersion: 1,
      assetContractId: TEST_CONTRACT,
      amountAtomic: '250000000',
      expiresAt: 1893456000,
    })}`;
    const payHtml = renderToStaticMarkup(
      createElement(PayRequestPage, {
        requestId: 'req-demo',
        initialFragment: fragment,
        walletSession: null,
        walletAdapter: null,
        onConnectWallet: vi.fn(),
        onNavigate: vi.fn(),
      }),
    );
    expect(payHtml).toContain('Review payment request');
    expect(payHtml).toContain('Awaiting your approval');
    expect(payHtml).not.toContain('Approved — No funds reserved');
    expect(payHtml).toContain('25.0000000 RSDEMO');
    expect(payHtml).toMatch(/<button[^>]*disabled=""[^>]*>Approve terms/);
    expect(payHtml).toContain('No tokens will move');

    const mandateHtml = renderToStaticMarkup(
      createElement(MandatePage, {
        mandateId: DEMO_VERIFIED_MANDATE_ID,
        walletSession: null,
        walletAdapter: null,
        onConnectWallet: vi.fn(),
        onNavigate: vi.fn(),
      }),
    );
    expect(mandateHtml).toContain('Mandate details');
  });
});

describe('WS-6A Regression Tests: Disclosures, A11y, Routes, and Expiry Guard', () => {
  it('renders mandatory PRD §6.4 / SG-06 disclosures and single banner landmark on every P0 route + 404', () => {
    const routes = [
      '/',
      '/issuer',
      '/supplier',
      '/pay',
      '/pay/demo',
      '/mandates',
      `/mandates/${DEMO_VERIFIED_MANDATE_ID}`,
      '/verify',
      `/verify/${DEMO_VERIFIED_MANDATE_ID}`,
      '/unknown-route-404',
    ];

    for (const path of routes) {
      const html = renderToStaticMarkup(createElement(App, { initialPath: path }));
      expect(html).toContain('Stellar Testnet');
      expect(html).toContain('Demo issuer attested');
      expect(html).toContain('No funds reserved');
      expect(html).toContain('RSDEMO (Demo Token — Not USDC)');
      expect(html).toContain('<header');
      expect(html).toContain('<nav');
      expect(html).toContain('<main');
      expect(html).toContain('aria-label="Network and non-custodial disclosures"');
    }

    const notFoundHtml = renderToStaticMarkup(
      createElement(App, { initialPath: '/unknown-route-404' }),
    );
    expect(notFoundHtml).toContain('Page Not Found');
    expect(notFoundHtml).toContain('/unknown-route-404');
    expect(notFoundHtml).toContain('Return to Overview');
  });

  it('sets aria-current="page" on active navigation links', () => {
    const issuerHtml = renderToStaticMarkup(createElement(App, { initialPath: '/issuer' }));
    expect(issuerHtml).toContain('href="/issuer" aria-current="page"');

    const supplierHtml = renderToStaticMarkup(createElement(App, { initialPath: '/supplier' }));
    expect(supplierHtml).toContain('href="/supplier" aria-current="page"');
  });

  it('associates every form label with its input via htmlFor/id across console pages', () => {
    const assertLabelsMatchInputs = (html: string) => {
      const forMatches = [...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]);
      expect(forMatches.length).toBeGreaterThan(0);
      for (const id of forMatches) {
        expect(html).toContain(`id="${id}"`);
      }
    };

    assertLabelsMatchInputs(
      renderToStaticMarkup(
        createElement(IssuerPage, {
          walletSession: null,
          walletAdapter: null,
          onConnectWallet: vi.fn(),
        }),
      ),
    );

    assertLabelsMatchInputs(
      renderToStaticMarkup(
        createElement(SupplierPage, {
          walletSession: null,
          walletAdapter: null,
          onConnectWallet: vi.fn(),
          onNavigate: vi.fn(),
        }),
      ),
    );

    assertLabelsMatchInputs(
      renderToStaticMarkup(
        createElement(PayRequestPage, {
          requestId: 'req-a11y',
          initialFragment: '',
          walletSession: null,
          walletAdapter: null,
          onConnectWallet: vi.fn(),
          onNavigate: vi.fn(),
        }),
      ),
    );

    assertLabelsMatchInputs(
      renderToStaticMarkup(
        createElement(MandatePage, {
          mandateId: DEMO_VERIFIED_MANDATE_ID,
          walletSession: null,
          walletAdapter: null,
          onConnectWallet: vi.fn(),
          onNavigate: vi.fn(),
        }),
      ),
    );
  });

  it('displays an expiry alert on PayRequestPage when payment request expiresAt is in the past', () => {
    const expiredFragment = `#p=${encodePaymentRequestFragment({
      schema: PAYMENT_REQUEST_SCHEMA,
      merchantId: TEST_MERCHANT_ID,
      supplierInvoiceId: 'INV-2026-EXPIRED',
      buyer: TEST_G_BUYER,
      claimedRecipient: TEST_G_RECIPIENT,
      claimedRouteVersion: 1,
      assetContractId: TEST_CONTRACT,
      amountAtomic: '10000000',
      expiresAt: 1700000000,
    })}`;

    const html = renderToStaticMarkup(
      createElement(PayRequestPage, {
        requestId: 'req-expired',
        initialFragment: expiredFragment,
        walletSession: null,
        walletAdapter: null,
        onConnectWallet: vi.fn(),
        onNavigate: vi.fn(),
      }),
    );

    expect(html).toContain('Payment Request Expired');
    expect(html).toContain('role="alert"');
  });

  it('parses /pay and /mandates without IDs and preserves URL-encoded segments', () => {
    expect(parseRoute('/pay')).toEqual({ name: 'pay', requestId: '', fragment: '' });
    expect(parseRoute('/mandates/abc%20123')).toEqual({
      name: 'mandates',
      mandateId: 'abc 123',
    });
  });
});

describe('Responsive controls and public proof', () => {
  it('exposes a keyboard navigation target and a collapsed menu on every route', () => {
    for (const initialPath of ['/', '/issuer', '/supplier', '/pay', '/mandates', '/verify']) {
      const html = renderToStaticMarkup(createElement(App, { initialPath }));
      expect(html).toContain('href="#main"');
      expect(html).toContain('id="main"');
      expect(html).toContain('aria-controls="tasks"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('id="tasks"');
      expect(html).toContain('No funds reserved / Zero Escrow');
    }
  });
  it('announces mismatch, provides a recovery action and exposes both addresses', () => {
    const html = renderToStaticMarkup(
      createElement(WalletPanel, {
        account: TEST_G_BUYER,
        required: TEST_G_RECIPIENT,
        role: 'issuer',
        connect: vi.fn(),
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Reconnect wallet');
    expect(html).toContain('Show full required issuer');
    expect(html).toContain('Copy connected account');
  });
  it('provides an accessible copy target and a live result region', () => {
    const html = renderToStaticMarkup(
      createElement(AddressChip, { value: TEST_MERCHANT_ID, label: 'merchant ID' }),
    );
    expect(html).toContain(TEST_MERCHANT_ID);
    expect(html).toContain('aria-label="Copy merchant ID"');
    expect(html).toContain('role="status"');
  });
  it('disables busy actions', () => {
    const html = renderToStaticMarkup(createElement(Button, { busy: true, children: 'Signing' }));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
  });
  it.each(['VERIFIED', 'FAILED', 'PENDING', 'UNVERIFIABLE'] as const)(
    'keeps the %s verdict ahead of payment evidence',
    (verdict) => {
      const recorded = verdict === 'VERIFIED' || verdict === 'FAILED';
      const terms = {
        asset: TEST_CONTRACT,
        amountAtomic: '10000000',
        recipient: TEST_G_RECIPIENT,
        buyer: TEST_G_BUYER,
        merchantId: TEST_MERCHANT_ID,
        routeVersion: 1,
        invoiceDigest: '1'.repeat(64),
      };
      const result = {
        verdict,
        mandateId: DEMO_VERIFIED_MANDATE_ID,
        contractId: TEST_CONTRACT,
        mandate: { ...terms, invoiceKey: '2'.repeat(64) },
        merchant: {
          routeVersion: 3,
          activeRecipient: TEST_G_BUYER,
          admin: TEST_G_BUYER,
          issuer: TEST_G_BUYER,
        },
        receipt: recorded
          ? {
              ...terms,
              settledLedger: 6326872,
              settledAt: 1700000000,
              issuer: TEST_G_BUYER,
              identityDigestSnapshot: TEST_MERCHANT_ID,
            }
          : null,
        checks: [
          {
            id: 'invoice',
            label: 'Supplier invoice',
            status: verdict === 'FAILED' ? 'fail' : 'na',
            detail: 'Invoice comparison',
          },
        ],
        commitmentMatched: verdict === 'FAILED' ? false : null,
        txSource: 'unavailable',
      } as VerificationResult;
      const html = renderToStaticMarkup(createElement(ProofReceipt, { result }));
      expect(html.indexOf(verdict)).toBeGreaterThan(-1);
      expect(html.indexOf(verdict)).toBeLessThan(html.indexOf('1.0000000 RSDEMO'));
      expect(html.indexOf('1.0000000 RSDEMO')).toBeLessThan(html.indexOf('Verification checks'));
      expect(html).not.toContain('<table');
      if (recorded) {
        expect(html).toContain('historical route v1');
        expect(html).toContain('/ledger/6326872');
      }
      if (verdict !== 'VERIFIED') expect(html).not.toContain('Payment verified on Stellar Testnet');
      if (verdict === 'FAILED') expect(html).toContain('A receipt exists');
      if (verdict === 'UNVERIFIABLE') expect(html).toContain('Payment status is unknown');
    },
  );
});

describe('Track A Workspace Routes & AuthPage', () => {
  it('parses /login, /signup, and /app/* routes while keeping core routes intact', () => {
    expect(parseExtendedRoute('/login')).toEqual({ name: 'login' });
    expect(parseExtendedRoute('/signup')).toEqual({ name: 'signup' });
    expect(parseExtendedRoute('/app/onboarding')).toEqual({ name: 'app-onboarding' });
    expect(parseExtendedRoute('/app/dashboard')).toEqual({ name: 'app-dashboard' });
    expect(parseExtendedRoute('/app/contacts')).toEqual({ name: 'app-contacts' });
    expect(parseExtendedRoute('/app/invoices')).toEqual({ name: 'app-invoices' });
    expect(parseExtendedRoute('/app/invoices/new')).toEqual({ name: 'app-invoices-new' });
    expect(parseExtendedRoute('/app/payments')).toEqual({ name: 'app-payments' });
    expect(parseExtendedRoute('/app/settings')).toEqual({ name: 'app-settings' });

    expect(parseExtendedRoute('/')).toEqual({ name: 'home' });
    expect(parseExtendedRoute('/issuer')).toEqual({ name: 'issuer' });
    expect(parseExtendedRoute('/supplier')).toEqual({ name: 'supplier' });
    expect(parseExtendedRoute('/verify/demo')).toEqual({
      name: 'verify',
      mandateId: 'demo',
      txHash: null,
      invoiceId: null,
    });
  });

  it('renders AuthPage with Four-Layer Identity disclosure and NEVER shows dev bypass in prod', () => {
    const prodUnconfiguredAuth = createAuthClient({ isDev: false, neonAuthBaseUrl: '' });
    const prodHtml = renderToStaticMarkup(
      createElement(AuthPage, {
        initialMode: 'login',
        authClient: prodUnconfiguredAuth,
      }),
    );
    expect(prodHtml).toContain('does not attest an on-chain merchant or authorize wallet payments');
    expect(prodHtml).toContain('Neon Auth Configuration Required');
    expect(prodHtml).not.toContain('Continue in Local Dev Preview');

    const devPreviewAuth = createAuthClient({ isDev: true, neonAuthBaseUrl: '' });
    const devHtml = renderToStaticMarkup(
      createElement(AuthPage, {
        initialMode: 'signup',
        authClient: devPreviewAuth,
        sessionExpiredNotice: true,
      }),
    );
    expect(devHtml).toContain('Create workspace account');
    expect(devHtml).toContain('Session Expired');
    expect(devHtml).toContain('Continue in Local Dev Preview (No Cloud Credentials)');
  });
});
