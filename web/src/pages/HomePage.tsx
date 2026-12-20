import type { MouseEvent } from 'react';
import { explorerContractUrl, getAppConfig } from '../lib/config';
import { WORKSPACE_ROUTE_PATHS } from '../lib/router.ts';
import { Icon } from '../components/Icons';
import { Card, Fact } from '../components/Card';
import { AddressChip } from '../components/AddressChip';

// Public WS-4 example. The route smoke test pins this to the verifier fixture
// without requiring the Stellar SDK to render the landing page.
const example = '/verify/df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62';
const roles = [
  ['route', 'Supplier', 'Create a payment request', '/supplier'],
  ['wallet', 'Buyer', 'Review a request', '/pay'],
  ['proof', 'Verifier', 'Check a settlement', '/verify'],
  ['shield', 'Demo issuer', 'Manage suppliers', '/issuer'],
] as const;

export interface HomePageProps {
  onNavigate: (path: string) => void;
  isAuthenticated?: boolean;
}

function RouteIllustration() {
  return (
    <div className="relative isolate rounded-[2rem] bg-[radial-gradient(ellipse_at_60%_45%,#ffab75,#ffdec4_54%,#faf8f5_76%)] px-2 py-7 sm:p-9">
      <svg
        viewBox="0 0 400 350"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="absolute inset-0 -z-10 h-full w-full"
        fill="none"
      >
        <defs>
          <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="#c2410c" opacity=".22" />
          </pattern>
        </defs>
        <rect width="400" height="350" fill="url(#dots)" rx="40" />
        <path
          d="M97 70V146Q97 175 126 175H274Q303 175 303 204V280"
          stroke="white"
          strokeWidth="8"
        />
        <path
          d="M97 70V146Q97 175 126 175H274Q303 175 303 204V280"
          stroke="#c2410c"
          strokeWidth="2.5"
          strokeDasharray="6 4"
        />
        <path d="M271 70h57q18 0 18 18v9" stroke="#991b1b" strokeWidth="2" strokeDasharray="4 4" />
        <circle cx="346" cy="110" r="12" fill="#fff" stroke="#991b1b" />
        <path d="m341 105 10 10m-10 0 10-10" stroke="#991b1b" strokeWidth="2" />
      </svg>
      <div className="flex flex-col gap-9">
        {(
          [
            ['route', 'Verify the route.', 'Supplier receiving account'],
            ['wallet', 'Approve the terms.', 'Buyer authorization'],
            ['proof', 'Prove the payment.', 'Settlement receipt'],
          ] as const
        ).map(([icon, title, detail], i) => (
          <div
            key={icon}
            className={
              'flex w-[82%] items-center gap-3 rounded-2xl border border-white/80 p-4 shadow-[0_14px_28px_#77331720] ' +
              ['bg-white', 'self-end bg-ink text-white', 'bg-white'][i]
            }
          >
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-peach text-brand">
              <Icon name={icon} size={24} />
            </span>
            <div>
              <strong className="block tracking-tight sm:text-lg">{title}</strong>
              <span className="text-sm">{detail}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HomePage({ onNavigate, isAuthenticated = false }: HomePageProps) {
  const config = getAppConfig();

  const navigateAnchor = (e: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  const workspacePath = isAuthenticated
    ? WORKSPACE_ROUTE_PATHS.dashboard
    : WORKSPACE_ROUTE_PATHS.signup;

  return (
    <div className="space-y-12 md:space-y-16">
      <section className="grid items-center gap-8 lg:grid-cols-[1.12fr_1fr] lg:gap-12 lg:py-8">
        <div className="space-y-6">
          <p className="eyebrow flex items-center gap-2">
            <Icon name="route" /> Supplier payments on Stellar
          </p>
          <h1 className="text-[clamp(2.375rem,5.1vw,4.25rem)] leading-[1.06] font-bold tracking-[-.055em]">
            Know exactly
            <br /> who you're <span className="text-brand">paying.</span>
          </h1>
          <p className="max-w-lg text-lg leading-relaxed text-secondary">
            Check supplier payment instructions against an authorized route, approve exact terms and
            independently confirm settlement on Stellar Testnet.
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn brand"
              onClick={() => onNavigate(workspacePath)}
            >
              {isAuthenticated ? 'Open Business Workspace' : 'Sign up free (Testnet)'}{' '}
              <Icon name="arrow" />
            </button>
            <a
              href={example}
              className="btn outline-btn"
              onClick={(e) => navigateAnchor(e, example)}
            >
              Inspect example proof <Icon name="arrow" />
            </a>
            <button
              type="button"
              className="btn outline-btn"
              onClick={() => onNavigate('/supplier')}
            >
              Create payment request
            </button>
          </div>
          <p className="muted">No wallet needed to check proof. Approval alone moves no tokens.</p>
        </div>
        <RouteIllustration />
      </section>
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl">Choose your workspace</h2>
          <button
            type="button"
            className="btn small outline-btn"
            onClick={() =>
              onNavigate(
                isAuthenticated
                  ? WORKSPACE_ROUTE_PATHS.dashboard
                  : WORKSPACE_ROUTE_PATHS.login,
              )
            }
          >
            Open Business Workspace <Icon name="arrow" size={16} />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {roles.map(([icon, name, task, path]) => (
            <a
              href={path}
              key={name}
              className="card group text-ink transition-colors hover:border-brand hover:no-underline"
              onClick={(e) => navigateAnchor(e, path)}
            >
              <div className="mb-6 flex justify-between text-brand">
                <Icon name={icon} size={26} />
                <Icon name="arrow" />
              </div>
              <h3>{name}</h3>
              <p className="muted group-hover:underline">{task}</p>
            </a>
          ))}
        </div>
        <a
          href="/mandates"
          className="inline-flex min-h-11 items-center gap-2 font-semibold"
          onClick={(e) => navigateAnchor(e, '/mandates')}
        >
          Open an existing mandate <Icon name="arrow" />
        </a>
      </section>
      <Card className="grid gap-6 lg:grid-cols-[1fr_1.5fr]">
        <div className="space-y-3">
          <p className="eyebrow">Deployment</p>
          <h2>Stellar Testnet</h2>
          <p className="muted">
            The mock issuer attests demo identities only. RouteSeal does not perform legal KYB,
            verify delivery or hold funds. Testnet tokens have no real payment value.
          </p>
        </div>
        <dl className="facts">
          {[
            ['RouteSeal contract', config.contractId],
            ['RSDEMO SAC', config.allowedAssetContractId],
          ].map(([label, value]) => (
            <Fact
              key={label}
              label={
                <a
                  className="underline"
                  href={explorerContractUrl(value, config.explorerBaseUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {label}
                </a>
              }
            >
              <AddressChip label={label} value={value} />
            </Fact>
          ))}
        </dl>
      </Card>
    </div>
  );
}
