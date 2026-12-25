import type { InputHTMLAttributes } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** `tick` = a small box, for long lists. */
  look?: 'switch' | 'tick';
  /** What the whole row stands for. */
  'data-ref'?: string;
}

/** On or off: a native checkbox drawn as a switch, with its text. */
export function Toggle({ look = 'switch', className = '', title, children, 'data-ref': dataRef, ...input }: Props) {
  return (
    <label className={`check ${className}`} title={title} data-ref={dataRef}>
      <input {...input} type="checkbox" className={look} />
      {children && <span>{children}</span>}
    </label>
  );
}
