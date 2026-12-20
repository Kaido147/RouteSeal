import { useMemo, useState, type FormEvent } from 'react';
import { Button } from '../components/Button.tsx';
import { Card } from '../components/Card.tsx';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { Field } from '../components/Field.tsx';
import { SectionHeader } from '../components/SectionHeader.tsx';
import {
  AuthError,
  createAuthClient,
  type AuthClient,
  type AuthSession,
} from '../lib/auth/index.ts';
import type { RouteSealUiError } from '../lib/types.ts';

export type AuthTabMode = 'login' | 'signup';

export interface AuthPageProps {
  readonly initialMode?: AuthTabMode;
  readonly authClient?: AuthClient;
  readonly sessionExpiredNotice?: boolean;
  readonly onAuthenticated?: (session: AuthSession) => void;
  readonly onNavigate?: (path: string) => void;
}

function mapAuthErrorToUiError(err: unknown): RouteSealUiError {
  if (err instanceof AuthError) {
    switch (err.code) {
      case 'AUTH_NOT_CONFIGURED':
        return {
          layer: 'validation',
          prdCode: 'ERR_AUTH_NOT_CONFIGURED',
          title: 'Website Sign-In Not Configured',
          message: err.message,
          recommendedAction:
            'Configure VITE_NEON_AUTH_BASE_URL for Neon Auth or use public walletless routes (/verify/:id, /pay/:requestId).',
          technicalDetails: err.code,
        };
      case 'INVALID_CREDENTIALS':
        return {
          layer: 'validation',
          prdCode: 'ERR_INVALID_CREDENTIALS',
          title: 'Invalid Email or Password',
          message: err.message,
          recommendedAction: 'Check your email and password and try again.',
          technicalDetails: err.status ? `HTTP ${err.status}` : err.code,
        };
      case 'SESSION_EXPIRED':
        return {
          layer: 'validation',
          prdCode: 'ERR_SESSION_EXPIRED',
          title: 'Session Expired',
          message: err.message,
          recommendedAction: 'Sign in again to continue managing your off-chain workspace.',
          technicalDetails: err.code,
        };
      default:
        return {
          layer: 'validation',
          prdCode: `ERR_${err.code}`,
          title: 'Authentication Failed',
          message: err.message,
          recommendedAction: 'Verify your inputs and try again.',
          technicalDetails: err.status ? `${err.code} (HTTP ${err.status})` : err.code,
        };
    }
  }

  return {
    layer: 'unknown',
    prdCode: 'ERR_AUTH_UNKNOWN',
    title: 'Authentication Error',
    message: err instanceof Error ? err.message : 'Unable to complete authentication.',
    recommendedAction: 'Retry or check your network connection.',
    technicalDetails: err instanceof Error ? err.stack : String(err),
  };
}

export function AuthPage({
  initialMode = 'login',
  authClient: providedAuthClient,
  sessionExpiredNotice = false,
  onAuthenticated,
  onNavigate,
}: AuthPageProps) {
  const authClient = useMemo(() => providedAuthClient ?? createAuthClient(), [providedAuthClient]);

  const [tab, setTab] = useState<AuthTabMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RouteSealUiError | null>(null);

  const isUnconfiguredProduction = !authClient.isConfigured && !authClient.canUseLocalDevPreview;

  const switchTab = (next: AuthTabMode) => {
    setTab(next);
    setError(null);
    if (onNavigate) {
      onNavigate(next === 'signup' ? '/signup' : '/login');
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const session =
        tab === 'signup'
          ? await authClient.signUpWithEmail({ name, email, password })
          : await authClient.signInWithEmail({ email, password });
      onAuthenticated?.(session);
    } catch (err) {
      setError(mapAuthErrorToUiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLocalDevPreview = async () => {
    if (busy || !authClient.canUseLocalDevPreview) return;
    setError(null);
    setBusy(true);
    try {
      const session = await authClient.enterLocalDevPreview();
      onAuthenticated?.(session);
    } catch (err) {
      setError(mapAuthErrorToUiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-split">
      <div className="auth-intro">
        <SectionHeader
          kicker="Business workspace"
          title={tab === 'signup' ? 'Create workspace account' : 'Sign in to RouteSeal'}
          description="Manage your contacts, prepare invoices and review Testnet payments."
        />

        <ol className="identity-guide">
          <li>
            <b>Website profile</b> Your private business workspace.
          </li>
          <li>
            <b>Linked wallet</b> A saved address. Each transaction still needs your wallet
            signature.
          </li>
          <li>
            <b>On-chain merchant</b> Requires separate registration and acceptance.
          </li>
          <li>
            <b>Demo issuer</b> Attests Testnet merchants only.
          </li>
        </ol>
      </div>
      <Card className="space-y-4">
        {sessionExpiredNotice && (
          <div role="alert" className="failure">
            <h3>Session Expired</h3>
            <p>Your website session expired. Sign in again to access your workspace.</p>
          </div>
        )}

        {isUnconfiguredProduction && (
          <ErrorAlert
            error={{
              layer: 'validation',
              prdCode: 'ERR_AUTH_NOT_CONFIGURED',
              title: 'Neon Auth Configuration Required',
              message:
                'VITE_NEON_AUTH_BASE_URL is not configured for this build. Website login is disabled.',
              recommendedAction:
                'Set VITE_NEON_AUTH_BASE_URL to your Neon Auth endpoint or use walletless /verify/:id.',
              technicalDetails: 'AUTH_NOT_CONFIGURED (production mode)',
            }}
          />
        )}

        <div
          className="flex gap-2 border-b border-border pb-3"
          role="group"
          aria-label="Authentication mode"
        >
          <Button
            aria-pressed={tab === 'login'}
            className={tab === 'login' ? '' : 'outline-btn'}
            onClick={() => switchTab('login')}
          >
            Sign In
          </Button>
          <Button
            aria-pressed={tab === 'signup'}
            className={tab === 'signup' ? '' : 'outline-btn'}
            onClick={() => switchTab('signup')}
          >
            Create Account
          </Button>
        </div>

        <ErrorAlert error={error} onDismiss={() => setError(null)} />

        <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
          {tab === 'signup' && (
            <Field
              label="Display / Business Contact Name"
              type="text"
              autoComplete="name"
              placeholder="Northwind Freight Supply"
              value={name}
              change={setName}
              disabled={busy || isUnconfiguredProduction}
              hint="Off-chain workspace display name only (never an on-chain merchant attestation)."
            />
          )}

          <Field
            label="Email Address"
            type="email"
            autoComplete="email"
            placeholder="owner@company.example"
            value={email}
            change={setEmail}
            disabled={busy || isUnconfiguredProduction}
          />

          <Field
            label="Password"
            type="password"
            autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
            minLength={8}
            placeholder="At least 8 characters"
            value={password}
            change={setPassword}
            disabled={busy || isUnconfiguredProduction}
          />

          <div className="actions">
            <Button type="submit" busy={busy} disabled={isUnconfiguredProduction}>
              {tab === 'signup' ? 'Create Account' : 'Sign In'}
            </Button>
          </div>
        </form>
        <p className="muted">
          Creating a website account does not attest an on-chain merchant or authorize wallet
          payments.
        </p>

        {authClient.canUseLocalDevPreview && (
          <div className="space-y-2 border-t border-border pt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-secondary">
              Local Dev Preview (DEV Only — No Cloud Credentials)
            </p>
            <p className="text-sm text-secondary">
              <code>VITE_NEON_AUTH_BASE_URL</code> is unset in development mode. You can explore the
              workspace UI with in-memory fixture data.
            </p>
            <Button
              className="outline-btn"
              busy={busy}
              onClick={() => void handleLocalDevPreview()}
            >
              Continue in Local Dev Preview (No Cloud Credentials)
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
