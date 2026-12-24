import { useEffect, useMemo } from 'react';
import type { Img } from '../../effects/types';
import { readPixels } from '../../engine/source';
import { useT, type TextKey } from '../../i18n';
import { AI_MODELS, runAi } from '../../media/ai';
import { under } from '../../media/convert';
import {
  defaultEnhance,
  ENHANCE_STEPS,
  MAX_OUTPUT_PIXELS,
  SIGNED_STEPS,
  type EnhanceSettings,
  type EnhanceStep,
  type UpscaleFactor,
} from '../../media/enhance';
import { openImage, pixelsToPng } from '../../media/image';
import { runTask } from '../../media/queue';
import { useMedia } from '../../store/media';
import type { SourceImage } from '../../store/ui';
import { Slider } from '../Slider';
import { CompareView } from './CompareView';
import { ResultActions, useWork, WorkStatus } from './shared';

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
const DELAY_MS = 350;

/** The network's own answer is kept, so moving a slider does not run it again. */
let aiCache: { source: SourceImage; key: string; img: Img; engine: string } | null = null;

export function EnhanceTab({ source }: { source: SourceImage | null }) {
  const t = useT();
  const s = useMedia((m) => m.enhance);
  const ai = useMedia((m) => m.ai);
  const enhanced = useMedia((m) => m.enhanced);
  const state = useWork();
  const { run, cancel } = state;
  const put = (patch: Partial<EnhanceSettings>) => useMedia.getState().set({ enhance: { ...s, ...patch } });
  const key = useMemo(() => JSON.stringify([s, ai]), [s, ai]);
  const aiScale = s.upscale === 8 ? 4 : s.upscale;
  const aiKey = `${ai}|${aiScale}`;
  const aiReady = !ai || (aiCache?.source === source && aiCache?.key === aiKey);
  const anything = !!ai || s.upscale > 1 || (s.strength > 0 && ENHANCE_STEPS.some((k) => s.on[k] && s.amount[k] !== 0));

  const improve = () => {
    if (!source) return;
    void run(async (signal, show) => {
      let img: Img = readPixels(source.image, Infinity, source.colorSpace);
      let settings = s;
      if (ai) {
        if (!aiReady) {
          const made = await runAi(ai, img, aiScale, signal, (stage, value) =>
            show({ label: stage === 'download' ? 'Downloading the AI model, 5 MB, only once…' : 'AI is working…', value }),
          );
          aiCache = { source, key: aiKey, ...made };
        }
        img = aiCache!.img;
        settings = { ...s, upscale: s.upscale === 8 ? 2 : 1 };
      }
      show({ label: 'Improving…', value: 0 });
      const out = await under(
        signal,
        runTask({ kind: 'enhance', img, settings }, (value) => show({ label: 'Improving…', value })),
      );
      const name = `${source.name.replace(/(-enhanced)?\.[^.]+$/, '') || 'image'}-enhanced.png`;
      const image = await openImage(await pixelsToPng(out), name, source);
      if (!signal.aborted) useMedia.getState().set({ enhanced: { from: source, key, image } });
    });
  };

  // Ordinary steps show their real result at once; a network waits for its button.
  const fresh = enhanced?.from === source && enhanced?.key === key;
  useEffect(() => {
    if (!source || fresh || !aiReady || !anything) return;
    const timer = setTimeout(improve, DELAY_MS);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [source, key, anything]);

  const tooBig = (f: number) => !!source && source.width * source.height * f * f > MAX_OUTPUT_PIXELS;
  return (
    <>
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
            <button type="button" className="btn btn-accent media-ai-run" disabled={!source || !!state.work || aiReady} onClick={improve}>
              {t(aiReady ? 'AI is done' : 'Start AI')}
            </button>
          </>
        )}
        <WorkStatus state={state} />
      </section>
      {enhanced && enhanced.from === source && fresh && <ResultActions image={enhanced.image} use="Use the improved picture" />}
    </>
  );
}

export function EnhanceStage({ source }: { source: SourceImage }) {
  const { enhanced, enhance, ai } = useMedia();
  const after = enhanced?.from === source ? enhanced.image : null;
  return <CompareView before={source} after={after} busy={enhanced?.key !== JSON.stringify([enhance, ai])} />;
}
