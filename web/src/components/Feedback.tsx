import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
export function Skeleton({ label }: { label: string }) {
  return (
    <div className="card muted" role="status">
      {label}
      <div aria-hidden="true" className="skeleton" />
    </div>
  );
}
export function Reveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (
      !el ||
      !window.IntersectionObserver ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        el.classList.add('arrive');
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref}>{children}</div>;
}
export function Modal({
  children,
  titleId,
  close,
}: {
  children: ReactNode;
  titleId: string;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={close}>
      {children}
    </dialog>
  );
}
