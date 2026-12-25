import { useT, type TextKey } from '../../i18n';
import { defaultFilters, type Filters, type Look } from '../../media/ffmpegArgs';
import { useMedia } from '../../store/media';
import { Slider } from '../Slider';
import { NumberField } from './shared';

const LOOKS: { id: Look; label: TextKey }[] = [
  { id: 'none', label: 'As it is' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cold' },
  { id: 'vintage', label: 'Old photo' },
  { id: 'mono', label: 'Black and white' },
  { id: 'film', label: 'Cinema' },
];
const SIDES: { side: keyof Filters['crop']; label: TextKey }[] = [
  { side: 'left', label: 'Cut left, %' },
  { side: 'right', label: 'Cut right, %' },
  { side: 'top', label: 'Cut top, %' },
  { side: 'bottom', label: 'Cut bottom, %' },
];
const AMOUNTS: { key: 'brightness' | 'contrast' | 'saturation' | 'denoise' | 'sharpen' | 'blur'; label: TextKey; min: number }[] = [
  { key: 'brightness', label: 'Brightness', min: -100 },
  { key: 'contrast', label: 'Contrast', min: -100 },
  { key: 'saturation', label: 'Saturation', min: -100 },
  { key: 'denoise', label: 'Remove noise', min: 0 },
  { key: 'sharpen', label: 'Sharpness', min: 0 },
  { key: 'blur', label: 'Blur', min: 0 },
];

/** Turning, cropping and colours of a picture or a video. */
export function FilterSettings() {
  const t = useT();
  const tools = useMedia((m) => m.tools);
  const { filters } = tools;
  const change = (patch: Partial<Filters>) => useMedia.getState().set({ tools: { ...tools, filters: { ...filters, ...patch } } });
  return (
    <details className="advanced media-filters">
      <summary>{t('Turn, crop and filters')}</summary>
      <label className="bg-field">
        <span>{t('Turn')}</span>
        <select
          aria-label={t('Turn')}
          value={filters.rotate}
          onChange={(e) => change({ rotate: Number(e.target.value) as Filters['rotate'] })}
        >
          {[0, 90, 180, 270].map((r) => (
            <option key={r} value={r}>
              {r}°
            </option>
          ))}
        </select>
      </label>
      <div className="media-pair">
        {SIDES.map(({ side, label }) => (
          <NumberField
            key={side}
            label={t(label)}
            value={filters.crop[side]}
            min={0}
            max={90}
            onChange={(v) => change({ crop: { ...filters.crop, [side]: v } })}
          />
        ))}
      </div>
      <label className="bg-field">
        <span>{t('Mood of colours')}</span>
        <select aria-label={t('Mood of colours')} value={filters.look} onChange={(e) => change({ look: e.target.value as Look })}>
          {LOOKS.map((l) => (
            <option key={l.id} value={l.id}>
              {t(l.label)}
            </option>
          ))}
        </select>
      </label>
      {AMOUNTS.map(({ key, label, min }) => (
        <Slider
          key={key}
          label={t(label)}
          value={filters[key]}
          min={min}
          max={100}
          defaultValue={0}
          resetLabel={t('Reset parameter')}
          onReset={() => change({ [key]: 0 })}
          onChange={(v) => change({ [key]: v })}
        />
      ))}
      <button
        type="button"
        className="btn btn-small"
        onClick={() => useMedia.getState().set({ tools: { ...tools, filters: defaultFilters() } })}
      >
        {t('Reset')}
      </button>
    </details>
  );
}
