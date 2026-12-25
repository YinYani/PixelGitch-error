import type { ReactNode } from 'react';

/** A hint under or beside a control, on hover and on keyboard focus. The control keeps its own accessible name. */
export function Tooltip({ text, side = 'bottom', children }: { text: string; side?: 'bottom' | 'left'; children: ReactNode }) {
  return (
    <span className={`tip tip-${side}`}>
      {children}
      <span className="tip-text" aria-hidden="true">
        {text}
      </span>
    </span>
  );
}
