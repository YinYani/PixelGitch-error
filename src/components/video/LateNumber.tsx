import { useEffect, useRef, useState } from 'react';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onCommit: (v: number) => void;
}

/** A number that counts only when it is typed to the end (Enter or another field): half of it would move other things for good. */
export function LateNumber({ label, value, min, max, step = 1, disabled, onCommit }: Props) {
  const [text, setText] = useState<string | null>(null);
  /** Applies the typed number to what the field stood for while it was typed. */
  const apply = useRef<(() => void) | null>(null);
  const finish = () => {
    const run = apply.current;
    apply.current = null;
    setText(null);
    run?.();
  };
  // A press on another layer takes the field away before it is left.
  useEffect(
    () => () => {
      const run = apply.current;
      apply.current = null;
      run?.();
    },
    [],
  );
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={text ?? String(Number(value.toFixed(2)))}
      onChange={(e) => {
        const typed = e.target.value;
        setText(typed);
        apply.current = () => {
          const n = Number(typed);
          if (typed === '' || !Number.isFinite(n)) return;
          const next = Math.min(max, Math.max(min, n));
          if (next !== value) onCommit(next);
        };
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish();
        if (e.key === 'Escape') {
          apply.current = null;
          setText(null);
        }
      }}
    />
  );
}
