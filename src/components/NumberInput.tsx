import { useState, type InputHTMLAttributes } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'min' | 'max' | 'step' | 'type'> {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** With this text an empty field is allowed; it means 0. */
  blank?: string;
  onChange: (v: number) => void;
}

/**
 * A number that can be typed freely: the text stays as typed until the field is
 * left, and only numbers inside the limits are applied on the way.
 */
export function NumberInput({ value, min, max, step = 1, blank, onChange, ...rest }: Props) {
  const [draft, setDraft] = useState<{ text: string; value: number } | null>(null);
  const shown = blank !== undefined && value === 0 ? '' : String(Number(value.toFixed(2)));
  const round = (n: number) => (Number.isInteger(step) ? Math.round(n) : n);

  const finish = () => {
    if (!draft) return;
    setDraft(null);
    // The number was changed elsewhere since: that change stays.
    if (draft.value !== value) return;
    const n = Number(draft.text);
    // Left empty or half typed: the last good number comes back.
    if (draft.text === '' || !Number.isFinite(n) || (blank !== undefined && n === 0)) return;
    const next = Math.min(max, Math.max(min, round(n)));
    if (next !== value) onChange(next);
  };

  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      step={step}
      placeholder={blank}
      // A change from elsewhere (reset, undo, a slider) replaces the typed text.
      value={draft && draft.value === value ? draft.text : shown}
      onChange={(e) => {
        const text = e.target.value;
        const n = round(Number(text));
        const good = text === '' ? blank !== undefined : Number.isFinite(n) && ((n >= min && n <= max) || (blank !== undefined && n === 0));
        setDraft({ text, value: good ? n : value });
        if (good && n !== value) onChange(n);
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish();
      }}
    />
  );
}
