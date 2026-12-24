import { useEffect, useMemo, useRef, useState } from 'react';
import { FRACTAL_EFFECTS } from '../effects/fractal';
import { CATEGORIES, EFFECTS } from '../effects/registry';
import type { Img } from '../effects/types';
import { BACKGROUND_STYLES } from '../engine/background';
import { downloadBlob } from '../engine/export';
import { readPixels, toImageData } from '../engine/source';
import { startJob, type Job } from '../gif/client';
import { checkMemory, type GifReport, type JobEvent } from '../gif/job';
import { BLEND_MODES, effectDef, LAYER_CONTROLS, TIME_CURVES, paramDefs, type ControlKey, type Layer } from '../gif/layers';
import { useT, type TextKey } from '../i18n';
import { BACKGROUND_STYLE_KEYS } from '../store/backgrounds';
import { useEditor } from '../store/editor';
import { frameCount, GIF_LIMITS, useGif } from '../store/gif';
import { useUi } from '../store/ui';
import { ParamControl } from './ParamControl';
import { Slider } from './Slider';
import { UploadZone } from './UploadZone';
import { useLoadFile } from './useLoadFile';
import { useZoom } from './useZoom';

const RENDER_DEBOUNCE_MS = 200;

const CONTROL_LABELS: Record<ControlKey, TextKey> = {
  speed: 'Speed',
  intensity: 'Strength',
  opacity: 'Opacity',
  scale: 'Scale',
  motion: 'Motion Amount',
  smoothness: 'Smoothness',
  frequency: 'Frequency',
  brightness: 'Brightness',
  contrast: 'Contrast',
  saturation: 'Saturation',
  start: 'Start, %',
  duration: 'Duration, %',
};
/** Shown at once; the other controls are folded under "Advanced". */
const MAIN_CONTROLS: ControlKey[] = ['intensity', 'speed', 'opacity'];
const BLEND_LABELS: Record<Layer['blend'], TextKey> = {
  normal: 'Normal',
  screen: 'Screen',
  multiply: 'Multiply',
  overlay: 'Overlay',
  add: 'Add',
  difference: 'Difference',
};
const CURVE_LABELS: Record<Layer['curve'], TextKey> = {
  linear: 'Linear',
  easeInOut: 'Ease in and out',
  easeIn: 'Ease in',
  easeOut: 'Ease out',
};

const layerLabel = (l: Pick<Layer, 'kind' | 'ref'>): TextKey =>
  l.kind === 'effect' ? effectDef(l.ref)!.label : BACKGROUND_STYLE_KEYS[l.ref as (typeof BACKGROUND_STYLES)[number]];

const hexToRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const errorKey = (message: string): TextKey =>
  message === 'memory' ? 'Not enough memory: reduce the size or the number of frames' : 'GIF rendering failed';

/** The PNG downscaled to the GIF size; the original file and image stay untouched. */
function useBase(longSide: number): Img | null {
  const source = useUi((s) => s.source);
  return useMemo(() => (source ? readPixels(source.image, longSide) : null), [source, longSide]);
}

interface Preview {
  frames: (ImageData | undefined)[];
  ready: number;
  still: string[];
  error: TextKey | null;
  /** Completed render passes. */
  done: number;
}

/** Renders the loop in a worker whenever the composition changes. */
function usePreview(base: Img | null, count: number): Preview {
  const layers = useGif((s) => s.layers);
  const seed = useGif((s) => s.settings.seed);
  const [state, setState] = useState<Preview>({ frames: [], ready: 0, still: [], error: null, done: 0 });

  useEffect(() => {
    if (!base) return;
    let job: Job | null = null;
    const timer = setTimeout(() => {
      try {
        checkMemory(base.width, base.height, count);
      } catch {
        setState((prev) => ({ frames: [], ready: 0, still: [], error: errorKey('memory'), done: prev.done + 1 }));
        return;
      }
      // Old frames of the same size stay on screen until replaced.
      setState((prev) => ({
        frames:
          prev.frames.length === count && prev.frames[0]?.width === base.width ? prev.frames : new Array<ImageData | undefined>(count),
        ready: 0,
        still: [],
        error: null,
        done: prev.done,
      }));
      job = startJob({ kind: 'preview', base, layers, seed, frames: count }, (e: JobEvent) => {
        if (e.type === 'frame') {
          setState((prev) => {
            const frames = prev.frames.slice();
            frames[e.index] = toImageData(e.img);
            return { ...prev, frames, ready: e.index + 1 };
          });
        } else if (e.type === 'still') setState((prev) => ({ ...prev, still: e.uids }));
        else if (e.type === 'done') setState((prev) => ({ ...prev, done: prev.done + 1 }));
        else if (e.type === 'error') setState((prev) => ({ ...prev, error: errorKey(e.message) }));
      });
    }, RENDER_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      job?.cancel();
    };
  }, [base, layers, seed, count]);

  return base ? state : { frames: [], ready: 0, still: [], error: null, done: state.done };
}

function Player({ base, preview, count }: { base: Img | null; preview: Preview; count: number }) {
  const t = useT();
  const fps = useGif((s) => s.settings.fps);
  const set = useGif((s) => s.set);
  const [playing, setPlaying] = useState(true);
  const [position, setPosition] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const index = position % count;
  const loadFile = useLoadFile();

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setPosition((p) => (p + 1) % count), 1000 / fps);
    return () => clearInterval(id);
  }, [playing, fps, count]);

  const frame = preview.frames[index];
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !frame) return;
    if (c.width !== frame.width || c.height !== frame.height) {
      c.width = frame.width;
      c.height = frame.height;
    }
    c.getContext('2d')!.putImageData(frame, 0, 0);
    c.dataset.frame = String(index);
  }, [frame, index]);

  const step = (by: number) => {
    setPlaying(false);
    setPosition((p) => ((p % count) + by + count) % count);
  };
  const hasFrames = preview.frames.length > 0;
  // Tiny pictures are pixel art: they keep hard edges when enlarged.
  const pixelArt = useUi((s) => !!s.source && Math.max(s.source.width, s.source.height) <= 256);
  const [zoomRef, zoom] = useZoom({ size: hasFrames ? base : null, picture: base });
  const magnified = !zoom.isFit && zoom.scale * (window.devicePixelRatio || 1) >= 2;

  return (
    <div className="gif-stage">
      <div
        ref={zoomRef}
        className={`gif-view ${zoom.className}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          loadFile(e.dataTransfer.files[0]);
        }}
      >
        {hasFrames ? (
          <div className={`zoom-frame${pixelArt || magnified ? ' is-magnified' : ''}`} style={zoom.frame}>
            <canvas ref={canvasRef} className="gif-canvas" data-testid="gif-canvas" aria-label={t('GIF preview')} />
          </div>
        ) : (
          <div className="empty">
            <p className="empty-title">{t('No image yet')}</p>
            <p>{t('Load a PNG and pick effects to see the animation.')}</p>
          </div>
        )}
      </div>
      <div className="gif-controls">
        <button type="button" className="btn btn-small gif-play" disabled={!hasFrames} onClick={() => setPlaying(!playing)}>
          {t(playing ? 'Pause' : 'Play')}
        </button>
        <button
          type="button"
          className="btn btn-small gif-restart"
          disabled={!hasFrames}
          onClick={() => {
            setPosition(0);
            setPlaying(true);
          }}
        >
          {t('Restart')}
        </button>
        <button
          type="button"
          className="btn btn-small gif-prev"
          disabled={!hasFrames}
          aria-label={t('Previous frame')}
          onClick={() => step(-1)}
        >
          ‹
        </button>
        <button type="button" className="btn btn-small gif-next" disabled={!hasFrames} aria-label={t('Next frame')} onClick={() => step(1)}>
          ›
        </button>
        <input
          type="range"
          className="gif-timeline"
          min={0}
          max={count - 1}
          value={index}
          disabled={!hasFrames}
          aria-label={t('Timeline')}
          onChange={(e) => {
            setPlaying(false);
            setPosition(Number(e.target.value));
          }}
        />
        <span className="gif-counter" data-testid="gif-counter">
          {index + 1} / {count}
        </span>
        <label className="gif-fps">
          FPS
          <input
            type="number"
            min={GIF_LIMITS.fps.min}
            max={GIF_LIMITS.fps.max}
            value={fps}
            aria-label={t('Preview FPS')}
            onChange={(e) => set({ fps: Number(e.target.value) })}
          />
        </label>
      </div>
      <p
        className={`bg-status gif-status${preview.ready < preview.frames.length ? ' is-busy' : ''}`}
        data-ready={preview.ready}
        data-done={preview.done}
        aria-live="polite"
      >
        {preview.error
          ? t(preview.error)
          : hasFrames && preview.ready < preview.frames.length
            ? `${t('Rendering frames')} ${preview.ready} / ${preview.frames.length}`
            : ''}
      </p>
    </div>
  );
}

function EffectList() {
  const t = useT();
  const layers = useGif((s) => s.layers);
  const { toggle, importEditor, clear } = useGif.getState();
  const editorHasEffects = useEditor((s) => Object.values(s.settings.effects).some((e) => e.enabled));
  const has = (kind: Layer['kind'], ref: string) => layers.some((l) => l.kind === kind && l.ref === ref);
  const item = (kind: Layer['kind'], ref: string) => (
    <label key={ref} className="check gif-pick" data-ref={`${kind}:${ref}`}>
      <input type="checkbox" checked={has(kind, ref)} onChange={() => toggle(kind, ref)} />
      {t(layerLabel({ kind, ref }))}
    </label>
  );
  return (
    <aside className="panel gif-list">
      <UploadZone />
      <section className="panel-section">
        <h2>{t('GIF Effects')}</h2>
        <p className="hint">{t('Tick an effect and the picture starts moving.')}</p>
        <div className="gif-list-actions">
          <button
            type="button"
            className="btn btn-small gif-import"
            disabled={!editorHasEffects}
            onClick={() => importEditor(useEditor.getState().settings)}
          >
            {t('Take from editor')}
          </button>
          <button type="button" className="btn btn-small gif-clear" disabled={!layers.length} onClick={clear}>
            {t('Clear')}
          </button>
        </div>
        <fieldset className="gif-group gif-fractals">
          <legend>{t('Moving patterns')}</legend>
          {FRACTAL_EFFECTS.map((e) => item('effect', e.id))}
        </fieldset>
        {CATEGORIES.map((c) => (
          <fieldset key={c.id} className="gif-group">
            <legend>{t(c.label)}</legend>
            {EFFECTS.filter((e) => e.category === c.id).map((e) => item('effect', e.id))}
          </fieldset>
        ))}
        <fieldset className="gif-group">
          <legend>{t('Backgrounds')}</legend>
          {BACKGROUND_STYLES.map((s) => item('background', s))}
        </fieldset>
      </section>
    </aside>
  );
}

function LayerStack({ still }: { still: string[] }) {
  const t = useT();
  const layers = useGif((s) => s.layers);
  const selected = useGif((s) => s.selected);
  const { select, update, move, remove } = useGif.getState();
  if (!layers.length) return null;
  return (
    <section className="panel-section">
      <h2>{t('Your effects')}</h2>
      <ol className="gif-layers">
        {layers.map((l, i) => {
          const name = t(layerLabel(l));
          return (
            <li key={l.uid} className={`gif-layer${selected === l.uid ? ' is-selected' : ''}`} data-ref={`${l.kind}:${l.ref}`}>
              <input
                type="checkbox"
                checked={l.enabled}
                aria-label={`${t('Layer on')}: ${name}`}
                onChange={(e) => update(l.uid, { enabled: e.target.checked })}
              />
              <button type="button" className="gif-layer-name" onClick={() => select(l.uid)}>
                {name}
                {still.includes(l.uid) && (
                  <span className="gif-still" title={t('This effect does not move on this picture')}>
                    {' '}
                    ⚠
                  </span>
                )}
              </button>
              <button
                type="button"
                className="btn btn-small gif-up"
                disabled={i === 0}
                aria-label={`${t('Move earlier')}: ${name}`}
                onClick={() => move(l.uid, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn-small gif-down"
                disabled={i === layers.length - 1}
                aria-label={`${t('Move later')}: ${name}`}
                onClick={() => move(l.uid, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="btn btn-small gif-remove"
                aria-label={`${t('Delete')}: ${name}`}
                onClick={() => remove(l.uid)}
              >
                ×
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function LayerSettings({ still }: { still: string[] }) {
  const t = useT();
  const layer = useGif((s) => s.layers.find((l) => l.uid === s.selected));
  const { update, setParam } = useGif.getState();
  if (!layer) return null;
  const control = (key: ControlKey) => (
    <div key={key} data-control={key}>
      <Slider
        label={t(CONTROL_LABELS[key])}
        value={layer[key]}
        min={LAYER_CONTROLS[key].min}
        max={LAYER_CONTROLS[key].max}
        defaultValue={LAYER_CONTROLS[key].value}
        resetLabel={t('Reset parameter')}
        onReset={() => update(layer.uid, { [key]: LAYER_CONTROLS[key].value })}
        onChange={(v) => update(layer.uid, { [key]: v })}
      />
    </div>
  );
  return (
    <section className="panel-section gif-settings" data-testid="gif-layer-settings">
      <h2>{t(layerLabel(layer))}</h2>
      {still.includes(layer.uid) && <p className="error">{t('This effect does not move on this picture')}</p>}
      {MAIN_CONTROLS.map(control)}
      {layer.kind === 'background' && (
        <label className="check gif-under">
          <input
            type="checkbox"
            checked={layer.under}
            onChange={(e) =>
              update(layer.uid, {
                under: e.target.checked,
                // An opaque background on top would hide the PNG completely.
                ...(!e.target.checked && layer.opacity === 100 && layer.blend === 'normal'
                  ? { opacity: 60, blend: 'screen' as const }
                  : {}),
              })
            }
          />
          {t('Behind the picture')}
        </label>
      )}
      <details className="advanced">
        <summary>{t('Advanced')}</summary>
        {(Object.keys(LAYER_CONTROLS) as ControlKey[]).filter((key) => !MAIN_CONTROLS.includes(key)).map(control)}
        <label className="bg-field">
          <span>{t('Pace of movement')}</span>
          <select
            value={layer.curve}
            aria-label={t('Pace of movement')}
            onChange={(e) => update(layer.uid, { curve: e.target.value as Layer['curve'] })}
          >
            {TIME_CURVES.map((c) => (
              <option key={c} value={c}>
                {t(CURVE_LABELS[c])}
              </option>
            ))}
          </select>
        </label>
        <label className="bg-field">
          <span>{t('How it mixes with the picture')}</span>
          <select
            value={layer.blend}
            aria-label={t('How it mixes with the picture')}
            onChange={(e) => update(layer.uid, { blend: e.target.value as Layer['blend'] })}
          >
            {BLEND_MODES.map((m) => (
              <option key={m} value={m}>
                {t(BLEND_LABELS[m])}
              </option>
            ))}
          </select>
        </label>
        <label className="check gif-clip">
          <input type="checkbox" checked={layer.clip} onChange={(e) => update(layer.uid, { clip: e.target.checked })} />
          {t('Only on the picture itself')}
        </label>
        <h3>{t('Effect parameters')}</h3>
        {paramDefs(layer).map((p) => (
          <div key={p.key} data-param={p.key}>
            <ParamControl
              options={p.options}
              label={t(p.label)}
              value={layer.params[p.key]}
              min={p.min}
              max={p.max}
              step={p.step}
              onChange={(v) => setParam(layer.uid, p.key, v)}
            />
          </div>
        ))}
      </details>
    </section>
  );
}

type ExportState =
  | { status: 'idle' }
  | { status: 'busy'; progress: number }
  | { status: 'done'; report: GifReport; size: number }
  | { status: 'error'; message: TextKey }
  | { status: 'cancelled' };

function ExportPanel({ base }: { base: Img | null }) {
  const t = useT();
  const settings = useGif((s) => s.settings);
  const layers = useGif((s) => s.layers);
  const source = useUi((s) => s.source);
  const { set, setFrames } = useGif.getState();
  const [state, setState] = useState<ExportState>({ status: 'idle' });
  const jobRef = useRef<Job | null>(null);
  const count = frameCount(settings);

  useEffect(() => () => jobRef.current?.cancel(), []);

  const run = () => {
    if (!base || !source) return;
    setState({ status: 'busy', progress: 0 });
    jobRef.current = startJob(
      {
        kind: 'export',
        base,
        layers,
        seed: settings.seed,
        frames: count,
        gif: {
          delayMs: 1000 / settings.fps,
          quality: settings.quality,
          loop: settings.loop,
          loopCount: settings.loopCount,
          matte: settings.matte ? hexToRgb(settings.matte) : null,
        },
      },
      (e) => {
        if (e.type === 'progress') setState({ status: 'busy', progress: e.value });
        else if (e.type === 'error') setState({ status: 'error', message: errorKey(e.message) });
        else if (e.type === 'gif') {
          const name = source.name.replace(/\.[^.]+$/, '') || 'image';
          downloadBlob(new Blob([e.bytes], { type: 'image/gif' }), `${name}-PixelGitch-error.gif`);
          setState({ status: 'done', report: e.report, size: e.bytes.length });
        }
      },
    );
  };

  const number = (label: TextKey, value: number, range: { min: number; max: number }, apply: (v: number) => void, step = 1) => (
    <label className="bg-field gif-number">
      <span>{t(label)}</span>
      <input
        type="number"
        min={range.min}
        max={range.max}
        step={step}
        value={value}
        aria-label={t(label)}
        onChange={(e) => apply(Number(e.target.value))}
      />
    </label>
  );

  return (
    <section className="panel-section gif-export">
      <div className="gif-export-actions">
        <button type="button" className="btn btn-accent gif-render" disabled={!base || state.status === 'busy'} onClick={run}>
          {t('Download GIF')}
        </button>
        {state.status === 'busy' && (
          <button
            type="button"
            className="btn gif-cancel"
            onClick={() => {
              jobRef.current?.cancel();
              setState({ status: 'cancelled' });
            }}
          >
            {t('Cancel')}
          </button>
        )}
      </div>
      {state.status === 'busy' && <progress className="gif-progress" max={1} value={state.progress} />}
      {state.status === 'cancelled' && <p className="hint gif-result">{t('Stopped')}</p>}
      {state.status === 'error' && <p className="error gif-result">{t(state.message)}</p>}
      {state.status === 'done' && (
        <p
          className="hint gif-result"
          data-testid="gif-result"
          data-frames={state.report.frames}
          data-distinct={state.report.distinct}
          data-duration={state.report.durationMs}
          data-loop={state.report.loopCount ?? 'once'}
        >
          {t('GIF downloaded')}, {(state.size / 1048576).toFixed(1)} MB
          {state.report.distinct < 2 && <span className="error"> {t('The GIF has no movement')}</span>}
        </p>
      )}
      <details className="advanced">
        <summary>{t('Advanced')}</summary>
        {number('Frames per second', settings.fps, GIF_LIMITS.fps, (fps) => set({ fps }))}
        {number('Duration, s', Number(settings.duration.toFixed(2)), GIF_LIMITS.duration, (duration) => set({ duration }), 0.1)}
        {number('Frame count', count, GIF_LIMITS.frames, setFrames)}
        {number('GIF size, px', settings.longSide, GIF_LIMITS.longSide, (longSide) => set({ longSide }))}
        {base && (
          <p className="hint">
            {base.width} × {base.height}px
          </p>
        )}
        <Slider label={t('Quality')} value={settings.quality} min={1} max={100} onChange={(quality) => set({ quality })} />
        <label className="check">
          <input type="checkbox" checked={settings.loop} onChange={(e) => set({ loop: e.target.checked })} />
          {t('Loop')}
        </label>
        {settings.loop && number('Loop count (0 = forever)', settings.loopCount, GIF_LIMITS.loopCount, (loopCount) => set({ loopCount }))}
        <label className="check">
          <input type="checkbox" checked={settings.matte !== null} onChange={(e) => set({ matte: e.target.checked ? '#0b0a0f' : null })} />
          {t('Fill empty areas with a colour')}
        </label>
        {settings.matte !== null && (
          <input type="color" value={settings.matte} aria-label={t('Fill colour')} onChange={(e) => set({ matte: e.target.value })} />
        )}
        {number('Picture number', settings.seed, { min: 0, max: 2147483647 }, (seed) => set({ seed: Math.max(0, Math.floor(seed) || 0) }))}
      </details>
    </section>
  );
}

export function GifStudio() {
  const longSide = useGif((s) => s.settings.longSide);
  const settings = useGif((s) => s.settings);
  const count = frameCount(settings);
  const base = useBase(longSide);
  const preview = usePreview(base, count);
  return (
    <main className="gif-studio" data-testid="gif-studio">
      <EffectList />
      <Player base={base} preview={preview} count={count} />
      <aside className="panel gif-side">
        <ExportPanel base={base} />
        <LayerStack still={preview.still} />
        <LayerSettings still={preview.still} />
      </aside>
    </main>
  );
}
