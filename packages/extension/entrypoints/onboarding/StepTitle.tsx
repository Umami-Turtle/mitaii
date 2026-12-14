import { useEffect, useRef, type ReactNode } from 'react';

/**
 * When the learner moves to another step, focus goes to the new step's title, so a screen reader
 * reads where they are and Tab continues from there (the button they pressed is gone).
 */
export const titleFocus = { pending: false };

export function StepTitle({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!titleFocus.pending) return;
    titleFocus.pending = false;
    ref.current?.focus();
  }, []);
  return (
    <h2 id={id} ref={ref} tabIndex={-1} className={className}>
      {children}
    </h2>
  );
}
