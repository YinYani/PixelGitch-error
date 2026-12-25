import { useEffect, useMemo, useRef, useState } from 'react';
import type { Img } from '../../effects/types';
import { readPixels } from '../../engine/source';
import { useT, type TextKey } from '../../i18n';
import { AI_MODELS, runAi } from '../../media/ai';
import { readMovement, type Movement } from '../../media/animation';
import { under } from '../../media/convert';
import {
  defaultEnhance,
  ENHANCE_STEPS,
  SIGNED_STEPS,
  type EnhanceSettings,
  type EnhanceStep,
  type UpscaleFactor,
} from '../../media/enhance';
import { effectsPlan, type EffectsPlan } from '../../media/effectsFilm';
import { afterAi, aiScale, effectsSeconds, enhancedName, enhanceMovie, isTooBig, movieSeconds } from '../../media/enhanceMovie';
import { openImage, pixelsToPng } from '../../media/image';
import { runTask } from '../../media/queue';
import { useGif } from '../../store/gif';
import { useMedia, type EnhancedMovie } from '../../store/media';
import type { SourceImage } from '../../store/ui';
import { Slider } from '../Slider';
import { CompareView } from './CompareView';
import { durationText, MoviePanel, type MovieChoice } from './MoviePanel';
import { ResultActions, useWork, WorkStatus } from './shared';
import { useEffectMs } from './useEffectMs';

const LABELS: Record<EnhanceStep, TextKey> = {
  jpeg: 'Remove JPG squares',
  denoise: 'Remove noise',
  deblur: 'Remove blur',
  lighting: 'Fix the light',
  detail: 'More detail',
  sharpen: 'Sharpness',
  contrast: 'Contrast',
  color: 'Colour',
  brightness: 'Brightness',
};
/** Pause between two starts; a slider that keeps moving does not push the next one away. */
const PAUSE_MS = 60;
/** A result this close is worth waiting for even if a setting has changed meanwhile. */
const PATIENCE_MS = 1200;

/** The network's own answer is kept, so moving a slider does not run it again. */
let aiCache: { source: SourceImage; key: string; img: Img; engine: string; ms: number } | null = null;

/** Frames and length of a moving picture; undefined = being read, null = it cannot be taken apart. */
function useMovement(source: SourceImage | null): Movement | null | undefined {
  const [known, setKnown] = useState<{ of: SourceImage; movement: Movement | null } | null>(null);
  useEffect(() => {
    if (!source?.animated) return;
    let live = true;
    void readMovement(source.original, `image/${source.format}`).then((movement) => live && setKnown({ of: source, movement }));
    return () => {
      live = false;
    };
  }, [source]);
  return known && known.of === source ? known.movement : undefined;
}

const resultKey = (settings: EnhanceSettings, ai: string | null, plan: EffectsPlan | null) => JSON.stringify([settings, ai, plan]);

/** The moving result for `source`, as long as the settings it was made with are still the same. */
function useMovie(source: SourceImage | null): EnhancedMovie | null {
  const { enhance, ai, enhancedMovie: made } = useMedia();
  const gif = useGif();
  if (!made || made.from !== source) return null;
  const plan = made.withEffects ? effectsPlan(gif, made.movement) : null;
  return made.key === resultKey(enhance, ai, plan) ? made : null;
}

export function EnhanceTab({ source }: { source: SourceImage | null }) {
  const t = useT();
  const s = useMedia((m) => m.enhance);
  const ai = useMedia((m) => m.ai);
  const enhanced = useMedia((m) => m.enhanced);
  const movie = useMovie(source);
  const movement = useMovement(source);
  const gif = useGif();
  const plan = useMemo(() => effectsPlan(gif, movement ?? null), [gif, movement]);
  const effectMs = useEffectMs(source, plan);
  const [moving, setMoving] = useState(false);
  /** How long the last sample took, without the network. */
  const [sampleMs, setSampleMs] = useState<{ source: SourceImage; ms: number } | null>(null);
  const state = useWork();
  const { run, cancel } = state;
  const put = (patch: Partial<EnhanceSettings>) => useMedia.getState().set({ enhance: { ...s, ...patch } });
  const key = useMemo(() => JSON.stringify([s, ai]), [s, ai]);
  const aiKey = `${ai}|${aiScale(s.upscale)}`;
  const aiReady = !ai || (aiCache?.source === source && aiCache?.key === aiKey);
  const hasSteps = ENHANCE_STEPS.some((k) => s.on[k] && s.amount[k] !== 0);
  const anything = !!ai || s.upscale > 1 || (s.strength > 0 && hasSteps);

  /** The last run: what it was for, when it began, and whether a button started it. */
  const started = useRef<{ source: SourceImage | null; key: string; at: number; byHand: boolean }>({
    source: null,
    key: '',
    at: 0,
    byHand: false,
  });

  const improve = (byHand: boolean) => {
    if (!source) return;
    started.current = { source, key, at: performance.now(), byHand };
    void run(async (signal, show) => {
      let img: Img = readPixels(source.image, Infinity, source.colorSpace);
      let settings = s;
      if (ai) {
        if (!aiReady) {
          const made = await runAi(ai, img, aiScale(s.upscale), signal, (stage, value) =>
            show({ label: stage === 'download' ? 'Downloading the AI model, 5 MB, only once…' : 'AI is working…', value }),
          );
          aiCache = { source, key: aiKey, ...made };
        }
        img = aiCache!.img;
        settings = afterAi(s);
      }
      show({ label: 'Improving…', value: 0 });
      const since = performance.now();
      const out = await under(
        signal,
        runTask({ kind: 'enhance', img, settings }, (value) => show({ label: 'Improving…', value })),
      );
      setSampleMs({ source, ms: performance.now() - since });
      const image = await openImage(await pixelsToPng(out), `${enhancedName(source)}.png`, source);
      if (!signal.aborted) useMedia.getState().set({ enhanced: { from: source, key, image } });
    });
  };

  const format = s.movie ?? (source?.format === 'gif' ? 'gif' : 'webp');
  const makeMovie = (withEffects: boolean) => {
    const wanted = withEffects ? plan : movement;
    if (!source || !wanted) return;
    started.current = { source, key, at: performance.now(), byHand: true };
    setMoving(true);
    void run(async (signal, show) => {
      const begun = performance.now();
      // A still picture is improved already: that is the sample on the screen.
      const still = movement ? null : readPixels((anything ? enhanced!.image : source).image);
      const effects = withEffects ? { plan: plan!, still } : null;
      const { image, after } = await enhanceMovie({ source, movement: movement ?? null, settings: s, ai, format, effects }, signal, {
        download: (value) => show({ label: 'Downloading the AI model, 5 MB, only once…', value }),
        progress: (done, value) => {
          const spent = (performance.now() - begun) / 1000;
          const left = value > 0 && spent > 3 ? `, ${t('left')} ${durationText(t, (spent / value) * (1 - value))}` : '';
          show({ label: 'Improving every frame…', value, detail: `(${done}/${wanted.frames}${left})` });
        },
      });
      if (signal.aborted) return;
      const madeWith = resultKey(s, ai, withEffects ? plan : null);
      useMedia.getState().set({
        enhancedMovie: { from: source, key: madeWith, withEffects, movement: movement ?? null, wanted, after, image },
      });
    }).finally(() => setMoving(false));
  };

  // Ordinary steps show their real result at once; a network waits for its button.
  const fresh = enhanced?.from === source && enhanced?.key === key;
  const auto = !!source && aiReady && anything;
  const working = !!state.work;
  useEffect(() => {
    const last = started.current;
    const same = last.source === source && last.key === key;
    // The same settings are not tried twice: they were stopped by hand or do not work.
    if (same || fresh || (working && last.byHand && last.source === source)) return;
    const drop = () => {
      last.key = '';
      cancel();
    };
    if (!auto) {
      drop();
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    if (working) {
      const left = last.source === source ? last.at + PATIENCE_MS - performance.now() : 0;
      timer = setTimeout(drop, Math.max(0, left));
    } else {
      timer = setTimeout(() => improve(false), Math.max(0, last.at + PAUSE_MS - performance.now()));
    }
    return () => clearTimeout(timer);
  }, [source, key, auto, fresh, working]);

  const tooBig = (f: number) => !!source && isTooBig(source, f, movement);
  // The sample of the first frame tells how long all of them will take.
  const frameMs = !anything ? 0 : sampleMs?.source === source && aiReady ? sampleMs.ms : null;
  const aiMs = ai && aiReady ? (aiCache?.ms ?? 0) : 0;
  const waitsForAi = !!ai && !aiReady;
  const tooBigFor = (wanted: Movement | null | undefined, withEffects: boolean): TextKey | null => {
    if (!source || !isTooBig(source, s.upscale, wanted, withEffects)) return null;
    return wanted ? 'Not enough memory for all frames at this size. Choose a smaller increase.' : 'The result would be too big';
  };
  const plain: MovieChoice = {
    frames: movement?.frames ?? null,
    seconds: source && movement && anything && frameMs !== null ? movieSeconds(source, s.upscale, movement, frameMs, aiMs) : null,
    problem:
      movement && waitsForAi
        ? 'AI works on every frame and may take very long. First press “Start AI”: it does one frame and shows the time.'
        : tooBigFor(movement, false),
    ready: anything && (!movement || aiReady),
    done: movement ? !!movie && !movie.withEffects : fresh && !movie,
    onStart: () => {
      if (movement) makeMovie(false);
      else if (fresh) useMedia.getState().set({ enhancedMovie: null });
      else improve(true);
    },
  };
  const effects: MovieChoice = {
    frames: plan?.frames ?? null,
    seconds:
      source && plan && effectMs !== null && frameMs !== null
        ? effectsSeconds(source, s.upscale, plan, effectMs, movement ?? null, frameMs, aiMs)
        : null,
    problem: !plan ? 'No effects yet. Add them in GIF Effects.' : waitsForAi ? 'First press “Start AI”.' : tooBigFor(plan, true),
    ready: !anything || (movement ? aiReady : fresh),
    done: !!movie?.withEffects,
    onStart: () => makeMovie(true),
  };
  // Until a moving picture has been read, nothing can be promised about its frames.
  const panel = !!source && (!source.animated || movement !== undefined);
  return (
    <>
      {/* A long run must not be lost by touching a slider. */}
      <fieldset className="media-lock" disabled={moving}>
        <section className="panel-section media-controls">
          <h2>{t('Make it bigger')}</h2>
          <div className="media-formats" role="group" aria-label={t('Make it bigger')}>
            {([1, 2, 4, 8] as UpscaleFactor[]).map((f) => (
              <button
                key={f}
                type="button"
                data-upscale={f}
                disabled={tooBig(f)}
                title={tooBig(f) ? t('The result would be too big') : undefined}
                className={`btn btn-small${s.upscale === f ? ' is-active' : ''}`}
                aria-pressed={s.upscale === f}
                onClick={() => put({ upscale: f })}
              >
                {f === 1 ? t('No') : `${f}×`}
              </button>
            ))}
          </div>
          {source && s.upscale > 1 && (
            <p className="hint">
              {source.width * s.upscale}×{source.height * s.upscale}
            </p>
          )}
          <h2>{t('Improve')}</h2>
          <Slider
            label={t('Overall strength')}
            value={s.strength}
            min={0}
            max={200}
            disabled={!hasSteps}
            title={hasSteps ? undefined : t('Turn on an improvement first.')}
            defaultValue={100}
            resetLabel={t('Reset parameter')}
            onReset={() => put({ strength: 100 })}
            onChange={(strength) => put({ strength })}
          />
          {ENHANCE_STEPS.map((k) => (
            <div key={k} className="media-step" data-step={k}>
              <label className="check">
                <input type="checkbox" checked={s.on[k]} onChange={(e) => put({ on: { ...s.on, [k]: e.target.checked } })} />
                {t(LABELS[k])}
              </label>
              {s.on[k] && (
                <Slider
                  label={t('Strength')}
                  value={s.amount[k]}
                  min={SIGNED_STEPS.includes(k) ? -100 : 0}
                  max={100}
                  onChange={(v) => put({ amount: { ...s.amount, [k]: v } })}
                />
              )}
            </div>
          ))}
          <button
            type="button"
            className="btn btn-small media-reset"
            onClick={() => useMedia.getState().set({ enhance: defaultEnhance(), ai: null })}
          >
            {t('Reset')}
          </button>
        </section>
        <section className="panel-section media-ai">
          <h2>{t('Artificial intelligence')}</h2>
          {[null, ...AI_MODELS].map((m) => (
            <label key={m?.id ?? 'none'} className="check media-model" data-model={m?.id ?? 'none'}>
              <input
                type="radio"
                name="ai"
                checked={ai === (m?.id ?? null)}
                onChange={() => useMedia.getState().set({ ai: m?.id ?? null })}
              />
              <span>
                {m ? t(m.label) : t('Without AI')}
                {m && <small className="hint">{t(m.about)}</small>}
              </span>
            </label>
          ))}
          {ai && (
            <>
              <p className="hint">
                {t('Works on your device. A big picture may take several minutes.')}
                {s.upscale === 8 && ` ${t('AI enlarges 4 times, the rest is ordinary enlarging.')}`}
              </p>
              <button
                type="button"
                className="btn btn-accent media-ai-run"
                disabled={!source || !!state.work || aiReady}
                onClick={() => improve(true)}
              >
                {t(aiReady ? 'AI is done' : 'Start AI')}
              </button>
            </>
          )}
          {!panel && <WorkStatus state={state} />}
        </section>
      </fieldset>
      {source?.animated && movement === null && (
        <p className="media-warning">{t('This browser cannot take the animation apart: only the first frame will be saved.')}</p>
      )}
      {panel && (
        <MoviePanel
          size={`${source.width * s.upscale}×${source.height * s.upscale}`}
          plain={plain}
          effects={effects}
          format={format}
          sizesOff={!!movement && !tooBig(s.upscale) && tooBig(8)}
          moving={moving}
          result={movie}
          status={<WorkStatus state={state} />}
          onFormat={(f) => put({ movie: f })}
        />
      )}
      {movie ? (
        <ResultActions image={movie.image} use="Use the improved picture" />
      ) : (
        !movement && panel && fresh && <ResultActions image={enhanced!.image} use="Use the improved picture" />
      )}
    </>
  );
}

export function EnhanceStage({ source }: { source: SourceImage }) {
  const { enhanced, enhance, ai } = useMedia();
  const key = JSON.stringify([enhance, ai]);
  const movie = useMovie(source)?.image;
  const after = movie ?? (enhanced?.from === source ? enhanced.image : null);
  return <CompareView before={source} after={after} busy={!movie && enhanced?.key !== key} />;
}
