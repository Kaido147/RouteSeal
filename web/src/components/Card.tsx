import type { ComponentProps, ReactNode } from 'react';
export function Card({ className = '', ...props }: ComponentProps<'section'>) {
  return <section className={'card ' + className} {...props} />;
}
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
