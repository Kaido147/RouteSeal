import { useEffect, useState } from 'react';
import { Button } from './Button';
import { Icon } from './Icons';
export function CopyButton({
  value,
  label,
  compact = false,
}: {
  value: string;
  label: string;
  compact?: boolean;
}) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (feedback !== 'Copied') return;
    const timer = setTimeout(() => setFeedback(''), 2200);
    return () => clearTimeout(timer);
  }, [feedback]);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center">
      <Button
        className="quiet small"
        aria-label={'Copy ' + label}
        onClick={async () => {
          setFeedback('');
          try {
            await navigator.clipboard.writeText(value);
            setFeedback('Copied');
          } catch {
            setFeedback('Copy failed. Select and copy manually.');
          }
        }}
      >
        <Icon name={feedback === 'Copied' ? 'check' : 'copy'} size={16} />
        {!compact && 'Copy ' + label}
      </Button>
      <span role="status" className={feedback === 'Copied' ? 'confirmation' : 'text-sm'}>
        {feedback}
      </span>
    </span>
  );
}
export function AddressChip({
  value,
  label = 'address',
  compact = false,
}: {
  value: string;
  label?: string;
  compact?: boolean;
}) {
  const [full, setFull] = useState(false);
  return (
    <span className="inline-flex max-w-full items-center gap-1 align-middle text-sm">
      {compact ? (
        <Button
          className="quiet small font-mono"
          aria-expanded={full}
          aria-label={(full ? 'Collapse ' : 'Show full ') + label}
          onClick={() => setFull(!full)}
        >
          {full ? value : value.slice(0, 6) + '…' + value.slice(-6)}
        </Button>
      ) : (
        <code>{value}</code>
      )}
      <CopyButton key={value} value={value} label={label} compact />
    </span>
  );
}
