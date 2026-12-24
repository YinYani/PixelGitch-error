import type { ComponentProps } from 'react';
import { useT, type TextKey } from '../i18n';
import { Slider } from './Slider';

/** An effect setting: a slider, or a list when its values have names. */
export function ParamControl({ options, ...slider }: ComponentProps<typeof Slider> & { options?: TextKey[] }) {
  const t = useT();
  if (!options) return <Slider {...slider} />;
  const { label, value, min, disabled, onChange } = slider;
  return (
    <label className={`param-list${disabled ? ' is-disabled' : ''}`}>
      <span>{label}</span>
      <select value={value} disabled={disabled} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map((name, i) => (
          <option key={name} value={min + i}>
            {t(name)}
          </option>
        ))}
      </select>
    </label>
  );
}
