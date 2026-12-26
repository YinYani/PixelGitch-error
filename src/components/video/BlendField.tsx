import { useT, type TextKey } from '../../i18n';
import { BLENDS, type BlendMode } from '../../video/blend';

const BLEND_NAMES: Record<BlendMode, TextKey> = {
  normal: 'Normal',
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  softLight: 'Soft light',
  hardLight: 'Hard light',
  difference: 'Difference',
  add: 'Add',
  darken: 'Darken',
  lighten: 'Lighten',
};

export function BlendField({ value = 'normal', onChange }: { value?: BlendMode; onChange: (mode: BlendMode | undefined) => void }) {
  const t = useT();
  return (
    <label className="bg-field">
      <span>{t('Blending')}</span>
      <select
        aria-label={t('Blending')}
        value={value}
        onChange={(e) => onChange(e.target.value === 'normal' ? undefined : (e.target.value as BlendMode))}
      >
        {(Object.keys(BLENDS) as BlendMode[]).map((mode) => (
          <option key={mode} value={mode}>
            {t(BLEND_NAMES[mode])}
          </option>
        ))}
      </select>
    </label>
  );
}
