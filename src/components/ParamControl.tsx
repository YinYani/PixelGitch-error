import type { ComponentProps } from 'react';
import { useT, type TextKey } from '../i18n';
import { Slider } from './Slider';

type Props = ComponentProps<typeof Slider> & {
  options?: TextKey[];
  /** The parameter that is 0 now, so that this one does nothing. */
  blocker?: TextKey;
};

/** An effect setting: a slider, or a list when its values have names. */
export function ParamControl({ options, blocker, disabled, ...slider }: Props) {
  const t = useT();
  const off = disabled || !!blocker;
  const reason = blocker && !disabled ? t('Does nothing while “{name}” is 0.').replace('{name}', t(blocker)) : undefined;
  if (!options) return <Slider {...slider} disabled={off} title={reason} />;
  const { label, value, min, onChange } = slider;
  return (
    <label className={`param-list${off ? ' is-disabled' : ''}`} title={reason}>
      <span>{label}</span>
      <select value={value} disabled={off} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map((name, i) => (
          <option key={name} value={min + i}>
            {t(name)}
          </option>
        ))}
      </select>
    </label>
  );
}
