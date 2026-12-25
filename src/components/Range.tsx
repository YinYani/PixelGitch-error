import type { CSSProperties, InputHTMLAttributes } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'min' | 'max' | 'onChange'> {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}

/** The bare track with a thumb; the part before the thumb is filled. */
export function Range({ value, min, max, onChange, style, ...rest }: Props) {
  const fill = max > min ? (value - min) / (max - min) : 0;
  return (
    <input
      {...rest}
      type="range"
      min={min}
      max={max}
      value={value}
      style={{ ...style, '--fill': fill } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}
