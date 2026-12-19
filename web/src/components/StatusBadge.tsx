import type { DerivedMandateStatus, MerchantStatus } from '../lib/types.ts';

export type BadgeStatus = DerivedMandateStatus | MerchantStatus;

const STATUS_META: Record<
  BadgeStatus,
  { label: string; icon: string; className: string }
> = {
  Active: {
    label: 'Active',
    icon: '●',
    className: 'border-sky-400/50 bg-sky-500/15 text-sky-200',
  },
  Stale: {
    label: 'Stale',
    icon: '⚠',
    className: 'border-amber-400/50 bg-amber-500/20 text-amber-200',
  },
  Blocked: {
    label: 'Blocked',
    icon: '⛔',
    className: 'border-rose-400/50 bg-rose-500/20 text-rose-200',
  },
  Expired: {
    label: 'Expired',
    icon: '◷',
    className: 'border-slate-500/60 bg-slate-800 text-slate-200',
  },
  Settled: {
    label: 'Settled',
    icon: '✓',
    className: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200',
  },
  Cancelled: {
    label: 'Cancelled',
    icon: '✕',
    className: 'border-slate-600 bg-slate-900 text-slate-300',
  },
  Revoked: {
    label: 'Revoked',
    icon: '⛔',
    className: 'border-rose-400/50 bg-rose-500/20 text-rose-200',
  },
};

export interface StatusBadgeProps {
  status: BadgeStatus;
  className?: string;
}

export function StatusBadge({ status, className = '' }: StatusBadgeProps) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.className} ${className}`}
    >
      <span aria-hidden="true">{meta.icon}</span>
      <span>{meta.label}</span>
    </span>
  );
}
