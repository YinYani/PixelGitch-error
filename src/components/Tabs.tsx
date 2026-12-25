import { useLayoutEffect, useRef, type ReactNode } from 'react';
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
  /** `bar` = one row with a sliding mark, `chips` = separate buttons that wrap. */
  look?: 'bar' | 'chips';
  className?: string;
  /** Name of the data attribute that carries the id. */
  data?: string;
}

/** One choice out of a few. */
export function Tabs<V extends string | number>({ label, items, value, onChange, look = 'bar', className = '', data = 'tab' }: Props<V>) {
  const at = items.findIndex((x) => x.id === value);
  const bar = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);

  // The parts are as wide as their words, so the mark takes its place from the chosen button.
  useLayoutEffect(() => {
    const plate = mark.current;
    const buttons = [...(bar.current?.querySelectorAll<HTMLElement>(':scope > .btn') ?? [])];
    const chosen = buttons[at];
    if (!plate || !chosen) return;
    let [left, width] = [-1, -1];
    const moved = () => {
      const now = [chosen.offsetLeft, chosen.offsetWidth];
      if (now[0] === left && now[1] === width) return false;
      [left, width] = now;
      return true;
    };
    const place = () => Object.assign(plate.style, { transform: `translateX(${left}px)`, width: `${width}px` });
    moved();
    place();
    // It slides to another tab, but keeps up at once when the size or the language changes.
    const watch = new ResizeObserver(() => {
      if (!moved()) return;
      plate.style.transition = 'none';
      place();
      void plate.offsetWidth;
      plate.style.transition = '';
    });
    buttons.forEach((x) => watch.observe(x));
    return () => watch.disconnect();
  }, [at, items.length, look]);

  return (
    <div ref={bar} className={`tabs-${look} ${className}`} role="group" aria-label={label}>
      {look === 'bar' && at >= 0 && <span ref={mark} className="tabs-mark" aria-hidden="true" />}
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
