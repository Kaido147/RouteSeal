import { useId, useState, type ComponentProps } from 'react';
import { explorerTxUrl, getAppConfig } from '../lib/config';
export const hex = '[0-9a-fA-F]{64}';
export const account = 'G[A-Z2-7]{55}';
export function Field({
  label,
  value,
  change,
  hint,
  required = true,
  ...props
}: Omit<ComponentProps<'input'>, 'onChange' | 'value'> & {
  label: string;
  value: string;
  change: (value: string) => void;
  hint?: string;
}) {
  const id = useId();
  const [invalid, setInvalid] = useState('');
  const help =
    hint ??
    (props.pattern === hex
      ? 'Enter 64 hexadecimal characters.'
      : props.pattern === account
        ? 'Enter a Stellar public account starting with G.'
        : '');
  return (
    <div className="space-y-1.5">
      <label htmlFor={id}>
        {label}
        {!required ? ' (optional)' : ''}
      </label>
      <input
        {...props}
        id={id}
        required={required}
        value={value}
        aria-invalid={!!invalid}
        aria-describedby={id + '-note'}
        onChange={(e) => {
          setInvalid('');
          change(e.target.value);
        }}
        onInvalid={(e) => setInvalid(e.currentTarget.validationMessage)}
        onBlur={(e) => setInvalid(e.target.validationMessage)}
      />
      <p aria-live="polite" id={id + '-note'} className={invalid ? 'text-sm text-danger' : 'muted'}>
        {invalid} {help}
      </p>
    </div>
  );
}
export function TransactionNotice({
  notice,
}: {
  notice: { message: string; txHash: string } | null;
}) {
  return (
    notice && (
      <div role="status" className="success">
        {notice.message}{' '}
        <a
          className="block font-semibold underline"
          href={explorerTxUrl(notice.txHash, getAppConfig().explorerBaseUrl)}
          target="_blank"
          rel="noreferrer"
        >
          Inspect transaction on Stellar Expert
        </a>
        <code>{notice.txHash}</code>
      </div>
    )
  );
}
