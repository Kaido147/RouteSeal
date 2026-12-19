import type { RouteSealUiError } from '../lib/types.ts';

export interface ErrorAlertProps {
  error: RouteSealUiError | null | undefined;
  onDismiss?: () => void;
  className?: string;
}

export function ErrorAlert({ error, onDismiss, className = '' }: ErrorAlertProps) {
  if (!error) {
    return null;
  }

  return (
    <div
      role="alert"
      className={`rounded-xl border border-rose-500/40 bg-rose-950/35 p-4 text-sm text-rose-100 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span aria-hidden="true" className="text-rose-300">
              ⚠
            </span>
            <h3 className="font-semibold text-white">{error.title}</h3>
            <span className="rounded border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-200">
              {error.prdCode}
              {error.contractErrorCode !== undefined ? ` (#${error.contractErrorCode})` : ''}
            </span>
            <span className="rounded border border-slate-700 bg-slate-900/80 px-2 py-0.5 font-mono text-[11px] text-slate-300">
              {error.layer}
            </span>
          </div>
          <p className="text-sm text-rose-100">{error.message}</p>
        </div>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="rounded border border-rose-500/30 bg-rose-950/60 px-2 py-1 text-xs font-medium text-rose-200 hover:border-rose-400 hover:text-white focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            Dismiss
          </button>
        )}
      </div>

      <p className="mt-2.5 rounded-lg border border-rose-500/25 bg-slate-950/50 px-3 py-2 text-xs text-slate-200">
        <span className="font-semibold text-rose-200">Recommended action: </span>
        {error.recommendedAction}
      </p>

      {error.technicalDetails && (
        <details className="mt-2.5">
          <summary className="cursor-pointer select-none text-xs font-medium text-rose-200/90 hover:text-white focus:outline-none">
            Technical details
          </summary>
          <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] whitespace-pre-wrap break-all text-slate-300">
            {error.technicalDetails}
          </pre>
        </details>
      )}
    </div>
  );
}
