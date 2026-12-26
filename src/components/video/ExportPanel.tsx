import { downloadBlob } from '../../engine/export';
import { useT, type TextKey } from '../../i18n';
import { useQueue, type QueueItem } from '../../store/queue';
import { currentComp, useVideo } from '../../store/video';
import { GIF_MAX_FPS, keepsAlpha, MOVIE_FORMATS, planExport } from '../../video/export';
import { FPS_LIST } from '../../video/model';
import { cancelExport, saveFrame, startExport } from '../../video/run';
import { hasSound } from '../../video/model';
import { Button } from '../Button';
import { durationText } from '../media/MoviePanel';
import { formatBytes, NumberField, WorkStatus } from '../media/shared';
import { Section } from '../Panel';
import { Slider } from '../Slider';
import { Tabs } from '../Tabs';
import { Toggle } from '../Toggle';

const SIZES = [100, 75, 50, 25];
/** GIF files of more pixels than this get very big. */
const HEAVY_GIF = 150_000_000;

const QUEUE_LABELS = { waiting: 'Waiting', busy: 'Being saved', done: 'Saved', failed: 'Failed', stopped: 'Stopped' } as const satisfies Record<QueueItem['status'], TextKey>;

export function ExportPanel() {
  const t = useT();
  const comp = useVideo(currentComp);
  const project = useVideo((s) => s.project);
  const s = useVideo((x) => x.exportSettings);
  const state = useVideo((x) => x.exporting);
  const queue = useQueue((x) => x.items);
  const { setExport } = useVideo.getState();
  const plan = planExport(comp, s);
  const gif = s.format === 'gif';
  const sounds = hasSound(project, comp);
  const wrongEnd = s.to > 0 && s.to <= s.from;
  const busy = state.status === 'busy';
  const problem = !comp.layers.length
    ? t('The composition is empty.')
    : wrongEnd
      ? t('The end must be after the start.')
      : !plan.frames
        ? t('Nothing to save in this part.')
        : plan.tooBig
          ? t('The file would be too big for the browser. Lower the quality, the size or the length.')
          : null;
  const seconds = plan.seconds;
  return (
    <Section title={t('Export')} data-testid="export-panel">
      <Tabs
        look="chips"
        label={t('Format')}
        data="format"
        value={s.format}
        items={MOVIE_FORMATS.map((f) => ({ id: f, label: f === 'webm' ? 'WebM' : f.toUpperCase() }))}
        onChange={(format) => setExport({ format })}
      />
      <p className="hint">{gif ? 'GIF' : s.format === 'webm' ? 'VP9 + Opus' : 'H.264 + AAC'}</p>
      <div className="media-pair">
        <label className="bg-field gif-number">
          <span>{t('Resolution')}</span>
          <select aria-label={t('Resolution')} value={s.size} onChange={(e) => setExport({ size: Number(e.target.value) })}>
            {SIZES.map((size) => {
              const { width, height } = planExport(comp, { ...s, size });
              return (
                <option key={size} value={size}>
                  {width} × {height}
                </option>
              );
            })}
          </select>
        </label>
        <label className="bg-field gif-number">
          <span>{t('Frames per second')}</span>
          <select aria-label={t('Frames per second')} value={s.fps} onChange={(e) => setExport({ fps: Number(e.target.value) })}>
            <option value={0}>{gif ? Math.min(GIF_MAX_FPS, comp.fps) : comp.fps}</option>
            {FPS_LIST.filter((f) => f !== comp.fps && (!gif || f <= GIF_MAX_FPS)).map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
      </div>
      {!gif && <Slider label={t('Quality')} value={s.quality} min={1} max={100} onChange={(quality) => setExport({ quality })} />}
      <div className="media-pair">
        <NumberField label={t('From, s')} value={s.from} min={0} max={14400} step={0.01} blank="0" onChange={(from) => setExport({ from })} />
        <NumberField label={t('To, s')} value={s.to} min={0} max={14400} step={0.01} blank={t('End')} onChange={(to) => setExport({ to })} />
      </div>
      {!gif && sounds && (
        <>
          <Toggle checked={s.sound} onChange={(e) => setExport({ sound: e.target.checked })}>
            {t('With sound')}
          </Toggle>
          {s.sound && (
            <label className="bg-field">
              <span>{t('Sound quality, kbit/s')}</span>
              <select aria-label={t('Sound quality, kbit/s')} value={s.soundRate} onChange={(e) => setExport({ soundRate: Number(e.target.value) })}>
                {[96, 128, 192, 256, 320].map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      <p className="hint" data-testid="export-plan" data-frames={plan.frames}>
        {plan.width}×{plan.height}, {t('Frames')}: {plan.frames}, {seconds.toFixed(2)} {t('s')}
        {!gif && (
          <>
            , {(plan.bitrate / 1e6).toFixed(1)} {t('Mbit/s')}, {t('about')} {formatBytes(plan.bytes!)}
          </>
        )}
      </p>
      {gif && sounds && <p className="hint">{t('GIF has no sound.')}</p>}
      {gif && plan.width * plan.height * plan.frames > HEAVY_GIF && (
        <p className="media-warning">{t('This GIF will be very big. Choose a smaller size or fewer frames.')}</p>
      )}
      {s.format === 'webm' && comp.background === null && (
        <Toggle checked={!!s.alpha} onChange={(e) => setExport({ alpha: e.target.checked })}>
          {t('Keep transparency (slower)')}
        </Toggle>
      )}
      {!gif && comp.background === null && !keepsAlpha(comp, s) && (
        <p className="hint">{t('Empty places will be black. GIF, PNG and WebM can keep them transparent.')}</p>
      )}
      <Button look="accent" className="media-run video-export" disabled={!!problem} title={problem ?? undefined} onClick={startExport}>
        {t(busy ? 'Add to the queue' : 'Save video')}
      </Button>
      {problem && <p className="hint">{problem}</p>}
      <WorkStatus
        state={{
          work: busy
            ? {
                label: state.label,
                value: state.value,
                detail: [state.detail, state.left !== undefined && `${t('left')} ${durationText(t, state.left)}`].filter(Boolean).join(', '),
              }
            : null,
          problem: state.status === 'failed' ? state : null,
          cancel: cancelExport,
        }}
      />
      {queue.length > 1 && (
        <ul className="video-queue" data-testid="export-queue" aria-label={t('Queue')}>
          {queue.map((x) => (
            <li key={x.id} data-status={x.status}>
              <span>
                {x.name} · {x.settings.format.toUpperCase()}
              </span>
              <small>{t(QUEUE_LABELS[x.status])}</small>
              {x.status === 'waiting' && (
                <button type="button" className="video-mini" title={t('Take out of the queue')} aria-label={`${t('Take out of the queue')}: ${x.name}`} onClick={() => useQueue.getState().remove(x.id)}>
                  ×
                </button>
              )}
              {x.text && <p className="error">{t(x.text)}</p>}
            </li>
          ))}
        </ul>
      )}
      {state.status === 'done' && (
        <div className="video-done" role="status" data-testid="export-done" data-by={state.result.by} data-took={Math.round(state.result.took)}>
          <p>
            ✓ {t('Video saved')}: {state.result.width}×{state.result.height}, {state.result.fps} FPS, {state.result.seconds.toFixed(2)} {t('s')},{' '}
            {formatBytes(state.result.blob.size)}
          </p>
          <Button small onClick={() => downloadBlob(state.result.blob, state.name)}>
            {t('Download again')}
          </Button>
        </div>
      )}
      <Button small className="video-frame" disabled={!comp.layers.length} onClick={() => void saveFrame()}>
        {t('Save this frame (PNG)')}
      </Button>
    </Section>
  );
}
