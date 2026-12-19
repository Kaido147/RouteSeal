import type { DerivedMandateStatus, MerchantStatus } from '../lib/types.ts';

export type BadgeStatus = DerivedMandateStatus | MerchantStatus;

const STATUS_META: Record<BadgeStatus, { label: string; icon: string; className: string }> = {
  Active: {
    label: 'Active',
    icon: '●',
    className: 'bg-blue-50 text-blue-900',
  },
  Stale: {
    label: 'Stale',
    icon: '⚠',
    className: 'bg-warning-soft text-warning',
  },
  Blocked: {
    label: 'Blocked',
    icon: '×',
    className: 'bg-danger-soft text-danger',
  },
  Expired: {
    label: 'Expired',
    icon: '◷',
    className: 'bg-slate-100 text-secondary',
  },
  Settled: {
    label: 'Settled',
    icon: '✓',
    className: 'bg-success-soft text-success',
  },
  Cancelled: {
    label: 'Cancelled',
    icon: '✕',
    className: 'bg-slate-100 text-secondary',
  },
  Revoked: {
    label: 'Revoked',
    icon: '×',
    className: 'bg-danger-soft text-danger',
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
      className={`inline-flex items-center gap-1.5 rounded-full border-transparent px-2.5 py-0.5 text-sm font-semibold ${meta.className} ${className}`}
    >
      <span aria-hidden="true">{meta.icon}</span>
      <span>{meta.label}</span>
    </span>
  );
}
