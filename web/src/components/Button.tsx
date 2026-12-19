import type { ComponentProps } from 'react';
export function Button({
  className = '',
  type = 'button',
  busy,
  disabled,
  ...props
}: ComponentProps<'button'> & { busy?: boolean }) {
  return (
    <button
      type={type}
      className={'btn ' + className}
      aria-busy={busy}
      disabled={busy || disabled}
      {...props}
    />
  );
}
