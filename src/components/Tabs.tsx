import type { CSSProperties, ReactNode } from 'react';
import { Button } from './Button';

interface TabItem<V extends string | number> {
  id: V;
  label: ReactNode;
  className?: string;
  title?: string;
  lang?: string;
  disabled?: boolean;
}

interface Props<V extends string | number> {
  label: string;
  items: readonly TabItem<V>[];
  value: V | null;
  onChange: (id: V) => void;
  /** `bar` = equal parts with a sliding mark, `chips` = separate buttons that wrap. */
  look?: 'bar' | 'chips';
  className?: string;
  /** Name of the data attribute that carries the id. */
  data?: string;
}

/** One choice out of a few. */
export function Tabs<V extends string | number>({ label, items, value, onChange, look = 'bar', className = '', data = 'tab' }: Props<V>) {
  const at = items.findIndex((x) => x.id === value);
  const style = look === 'bar' ? ({ '--count': items.length, '--at': Math.max(0, at) } as CSSProperties) : undefined;
  return (
    <div className={`tabs-${look} ${className}`} role="group" aria-label={label} style={style}>
      {look === 'bar' && at >= 0 && <span className="tabs-mark" aria-hidden="true" />}
      {items.map(({ id, label: text, ...rest }) => (
        <Button
          key={id}
          small
          {...rest}
          {...{ [`data-${data}`]: id }}
          active={id === value}
          aria-pressed={id === value}
          onClick={() => onChange(id)}
        >
          {text}
        </Button>
      ))}
    </div>
  );
}
