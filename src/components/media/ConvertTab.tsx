import { useEffect, useState } from 'react';
import { useT, type TextKey } from '../../i18n';
import { CAN_DPI, CAN_EXIF, readExif } from '../../media/metadata';
import {
  canBeLossless,
  canMove,
  convertImage,
  hasQuality,
  settingsThatMatter,
  modeQuality,
  TARGETS,
  targetSize,
  type Converted,
  type ConvertMode,
  type ConvertSettings,
  type TargetFormat,
} from '../../media/convert';
import { useMedia } from '../../store/media';
import type { SourceImage } from '../../store/ui';
import { Slider } from '../Slider';
import { CompareView } from './CompareView';
import { formatBytes, NumberField, ResultActions, useWork, WorkStatus } from './shared';
import { STAGE_LABELS } from './stages';

const FORMAT_NAMES: Record<TargetFormat, string> = { png: 'PNG', jpeg: 'JPG', webp: 'WebP', avif: 'AVIF', tiff: 'TIFF', gif: 'GIF' };
const MODES: { id: ConvertMode; label: TextKey }[] = [
  { id: 'lossless', label: 'No loss' },
  { id: 'high', label: 'High quality' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'small', label: 'Small file' },
];
const NOTES: Record<Converted['notes'][number], TextKey> = {
  '16bit': 'This format keeps 8 bits per colour; the original has 16. PNG and TIFF keep all 16.',
  srgb: 'Very bright colours were fitted into ordinary ones: this format cannot keep them here.',
  frame: 'This format does not move: only the first frame was saved. For movement choose WebP or GIF.',
  frameOff: 'Only the first frame was saved: “Keep the movement” is off.',
  frameLost: 'This browser could not take the animation apart: only the first frame was saved.',
  timing: 'This format cannot repeat the speed exactly.',
  exif: 'This format cannot keep the camera data here.',
  dpi: 'This format does not store DPI.',
};

function qualityText(db: number | null): TextKey {
  if (db === null) return 'Not compared';
  if (db === Infinity) return 'Every pixel is the same';
  if (db >= 42) return 'Looks the same';
  if (db >= 34) return 'Very close';
  return db >= 28 ? 'Small differences' : 'Visible loss';
}

/** Whether the file carries camera data; null = not known yet. */
function useHasExif(source: SourceImage | null): boolean | null {
  const [found, setFound] = useState<{ of: SourceImage; exif: boolean } | null>(null);
  useEffect(() => {
    if (!source) return;
    let live = true;
    void source.original.arrayBuffer().then((data) => {
      // Reading it out of a TIFF is not supported.
      const exif = source.format !== 'tiff' && !!readExif(new Uint8Array(data));
      if (live) setFound({ of: source, exif });
    });
    return () => {
      live = false;
    };
  }, [source]);
  return found && found.of === source ? found.exif : null;
}

export function ConvertTab({ source }: { source: SourceImage | null }) {
  const t = useT();
  const s = useMedia((m) => m.convert);
  const converted = useMedia((m) => m.converted);
  const state = useWork();
  const put = (patch: Partial<ConvertSettings>) => {
    const next = { ...s, ...patch };
    if (!canBeLossless(next.format) && next.mode === 'lossless') next.mode = 'high';
    if ((patch.format || patch.mode) && patch.quality === undefined) next.quality = modeQuality(next.mode, next.format);
    useMedia.getState().set({ convert: next });
  };
  const result = converted && converted.from === source ? converted.result : null;
  const hasExif = useHasExif(source);
  const matters = source ? settingsThatMatter(source, s) : { colorSpace: true, level: s.format === 'png' || s.format === 'avif' };
  const size = source ? targetSize(source, s) : null;
  const losesAlpha = !!source?.alpha && (s.format === 'jpeg' || !s.keepAlpha);
  const moves = !!source?.animated && canMove(source.format, s.format);

  const run = () =>
    source &&
    void state.run(async (signal, show) => {
      show({ label: 'Converting…', value: null });
      const made = await convertImage(source, s, signal, { progress: (stage, value) => show({ label: STAGE_LABELS[stage], value }) });
      useMedia.getState().set({ converted: { from: source, result: made } });
    });
  const change = result && source ? Math.round((result.blob.size / source.original.size - 1) * 100) : 0;

  return (
    <>
      <section className="panel-section media-controls">
        <h2>{t('New format')}</h2>
        <div className="media-formats" role="group" aria-label={t('New format')}>
          {TARGETS.map((f) => (
            <button
              key={f}
              type="button"
              data-format={f}
              className={`btn btn-small${s.format === f ? ' is-active' : ''}`}
              aria-pressed={s.format === f}
              onClick={() => put({ format: f })}
            >
              {FORMAT_NAMES[f]}
            </button>
          ))}
        </div>
        {hasQuality(s.format) && (
          <>
            <div className="media-formats" role="group" aria-label={t('Quality')}>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-mode={m.id}
                  disabled={m.id === 'lossless' && !canBeLossless(s.format)}
                  className={`btn btn-small${s.mode === m.id ? ' is-active' : ''}`}
                  aria-pressed={s.mode === m.id}
                  onClick={() => put({ mode: m.id })}
                >
                  {t(m.label)}
                </button>
              ))}
            </div>
            {s.mode !== 'lossless' && (
              <Slider label={t('Quality')} value={s.quality} min={1} max={100} onChange={(quality) => put({ quality })} />
            )}
          </>
        )}
        {(s.format === 'png' || s.format === 'tiff') && <p className="hint">{t('This format never loses quality.')}</p>}
        {s.format === 'gif' && <p className="hint">{t('GIF keeps only 256 colours.')}</p>}
        {losesAlpha && (
          <div className="media-warning" data-testid="alpha-warning">
            <p>
              {t(
                s.format === 'jpeg'
                  ? 'JPG has no transparency. Choose the colour for the empty areas:'
                  : 'Choose the colour for the empty areas:',
              )}
            </p>
            <input type="color" value={s.fill} aria-label={t('Fill colour')} onChange={(e) => put({ fill: e.target.value })} />
          </div>
        )}
        {moves && (
          <label className="check">
            <input type="checkbox" checked={s.animate} onChange={(e) => put({ animate: e.target.checked })} />
            {t('Keep the movement')}
          </label>
        )}
        {source?.animated && !moves && (
          <p className="media-warning" data-testid="movement-warning">
            {t(
              s.format === 'webp' || s.format === 'gif'
                ? 'This browser cannot take the animation apart: only the first frame will be saved.'
                : 'This format does not move: only the first frame will be saved. For movement choose WebP or GIF.',
            )}
          </p>
        )}
        <button type="button" className="btn btn-accent media-run" disabled={!source || !!state.work} onClick={run}>
          {t('Convert')}
        </button>
        <WorkStatus state={state} />
        <details className="advanced">
          <summary>{t('Advanced')}</summary>
          <NumberField
            label={t('Width, px')}
            value={s.width}
            min={1}
            max={16384}
            blank={source ? String(size!.width) : ''}
            onChange={(width) => put({ width, ...(s.keepAspect ? { height: 0 } : {}) })}
          />
          <NumberField
            label={t('Height, px')}
            value={s.height}
            min={1}
            max={16384}
            blank={source ? String(size!.height) : ''}
            onChange={(height) => put({ height, ...(s.keepAspect ? { width: 0 } : {}) })}
          />
          <div className="media-formats" role="group" aria-label={t('Picture size')}>
            {[100, 75, 50, 25].map((p) => (
              <button
                key={p}
                type="button"
                className="btn btn-small"
                disabled={!source}
                onClick={() => put({ width: p === 100 ? 0 : Math.max(1, Math.round((source!.width * p) / 100)), height: 0 })}
              >
                {p}%
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={s.keepAspect} onChange={(e) => put({ keepAspect: e.target.checked })} />
            {t('Keep the proportions')}
          </label>
          {source?.alpha && s.format !== 'jpeg' && (
            <label className="check">
              <input type="checkbox" checked={s.keepAlpha} onChange={(e) => put({ keepAlpha: e.target.checked })} />
              {t('Keep transparency')}
            </label>
          )}
          {matters.level && (
            <NumberField
              label={t('Packing effort, 1–9')}
              value={s.level}
              min={1}
              max={9}
              blank={t('Automatic')}
              onChange={(level) => put({ level })}
            />
          )}
          {matters.colorSpace && (
            <label className="bg-field">
              <span>{t('Colour space')}</span>
              <select
                aria-label={t('Colour space')}
                value={s.colorSpace}
                onChange={(e) => put({ colorSpace: e.target.value as ConvertSettings['colorSpace'] })}
              >
                <option value="keep">{t('As in the original')}</option>
                <option value="srgb">sRGB</option>
                <option value="display-p3">Display P3</option>
              </select>
            </label>
          )}
          {CAN_EXIF.includes(s.format) && (
            <label className="check" title={hasExif === false ? t('This picture has no camera data.') : undefined}>
              <input
                type="checkbox"
                checked={s.metadata}
                disabled={hasExif === false}
                onChange={(e) => put({ metadata: e.target.checked })}
              />
              {t('Keep camera data (place, date)')}
            </label>
          )}
          {CAN_DPI.includes(s.format) && (
            <NumberField label="DPI" value={s.dpi} min={1} max={2400} blank={t('Do not write')} onChange={(dpi) => put({ dpi })} />
          )}
        </details>
      </section>
      {result && source && (
        <>
          <section
            className="panel-section"
            data-testid="convert-report"
            data-db={result.quality ?? 'none'}
            data-size={result.blob.size}
            data-animated={result.image.animated}
            data-frames={result.movement?.after.frames}
          >
            <table className="media-table">
              <thead>
                <tr>
                  <th />
                  <th>{t('Original')}</th>
                  <th>{t('Result')}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>{t('Format')}</th>
                  <td>{source.format.toUpperCase()}</td>
                  <td>{result.image.format.toUpperCase()}</td>
                </tr>
                <tr>
                  <th>{t('Picture size')}</th>
                  <td>
                    {source.width}×{source.height}
                  </td>
                  <td>
                    {result.image.width}×{result.image.height}
                  </td>
                </tr>
                <tr>
                  <th>{t('File size')}</th>
                  <td>{formatBytes(source.original.size)}</td>
                  <td>
                    {formatBytes(result.blob.size)} ({change > 0 ? '+' : ''}
                    {change}%)
                  </td>
                </tr>
                {result.movement && (
                  <tr data-testid="convert-frames">
                    <th>{t('Frame count')}</th>
                    {[result.movement.before, result.movement.after].map((m, i) => (
                      <td key={i}>{m ? `${m.frames}${m.ms ? ` (${(m.ms / 1000).toFixed(2)} ${t('s')})` : ''}` : '?'}</td>
                    ))}
                  </tr>
                )}
                <tr>
                  <th>{t('Quality')}</th>
                  <td>100%</td>
                  <td
                    title={result.quality !== null && Number.isFinite(result.quality) ? `PSNR ${result.quality.toFixed(1)} dB` : undefined}
                  >
                    {t(qualityText(result.quality))}
                  </td>
                </tr>
              </tbody>
            </table>
            {result.notes.map((n) => (
              <p key={n} className="hint" data-note={n}>
                {t(NOTES[n])}
              </p>
            ))}
          </section>
          <ResultActions image={result.image} use="Use this picture" />
        </>
      )}
    </>
  );
}

export function ConvertStage({ source }: { source: SourceImage }) {
  const converted = useMedia((m) => m.converted);
  return <CompareView before={source} after={converted?.from === source ? converted.result.image : null} busy={false} />;
}
