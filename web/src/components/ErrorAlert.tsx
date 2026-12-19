import { Button } from './Button';
import { Icon } from './Icons';
import type { RouteSealUiError } from '../lib/types.ts';

export interface ErrorAlertProps {
  error: RouteSealUiError | null | undefined;
  onDismiss?: () => void;
  retry?: () => void;
  className?: string;
}

export function ErrorAlert({ error, onDismiss, retry, className = '' }: ErrorAlertProps) {
  if (!error) return null;
  const network = error.prdCode === 'ERR_WALLET_NETWORK';
  return (
    <div className={'failure ' + className} role="alert">
      <h3 className="flex items-center gap-2">
        <Icon name="alert" />
        {network ? 'Switch your wallet to Stellar Testnet' : error.title}
      </h3>
      <p>{error.message}</p>
      <p className="mt-1 font-medium">{error.recommendedAction}</p>
      <details>
        <summary>Technical details</summary>
        <code>
          {error.prdCode}
          {error.contractErrorCode !== undefined
            ? ' (#' + error.contractErrorCode + ')'
            : ''} · {error.layer}
        </code>
        <pre>{error.technicalDetails?.replace(/S[A-Z2-7]{55}/g, '[redacted]')}</pre>
      </details>
      <div className="actions">
        {retry && (
          <Button className="small outline-btn" onClick={retry}>
            Reconnect wallet
          </Button>
        )}
        {onDismiss && (
          <Button className="small quiet" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
    </div>
  );
}
