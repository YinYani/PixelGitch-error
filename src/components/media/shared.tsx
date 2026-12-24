import { useEffect, useRef, useState } from 'react';
import { downloadBlob } from '../../engine/export';
import { useT, type TextKey } from '../../i18n';
import { sendTo } from '../../media/image';
import { Cancelled } from '../../media/ffmpeg';
import { useMedia } from '../../store/media';
import { useUi, type AppMode, type SourceImage } from '../../store/ui';

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;

interface Work {
  label: TextKey;
  /** null = unknown. */
  value: number | null;
}

/** One running operation of a tab: progress, cancel, and an error in plain words. */
export function useWork() {
  const [work, setWork] = useState<Work | null>(null);
  const [problem, setProblem] = useState<{ text: TextKey; detail?: string } | null>(null);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const cancel = () => current.current?.abort();
  const run = async (job: (signal: AbortSignal, show: (w: Work) => void) => Promise<void>): Promise<void> => {
    current.current?.abort();
    const mine = new AbortController();
    current.current = mine;
    const live = () => current.current === mine;
    setProblem(null);
    setWork({ label: 'Working…', value: null });
    try {
      await job(mine.signal, (w) => live() && setWork(w));
    } catch (err) {
      if (!live()) return;
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof Cancelled || mine.signal.aborted) setProblem({ text: 'Stopped' });
      else if (/memory|alloc|too large/i.test(message))
        setProblem({ text: 'The picture or file is too big for this device. Choose a smaller size.' });
      else if (message === 'ffmpeg-load' || message === 'ai-load' || /fetch|import/i.test(message))
        setProblem({ text: 'Could not download the tool. Check the internet and try again.' });
      else setProblem({ text: 'It did not work. Try other settings.', detail: message });
    } finally {
      if (live()) {
        current.current = null;
        setWork(null);
      }
    }
  };
  return { work, problem, run, cancel };
}

export function WorkStatus({ state }: { state: Pick<ReturnType<typeof useWork>, 'work' | 'problem' | 'cancel'> }) {
  const t = useT();
  const { work, problem, cancel } = state;
  if (work) {
    return (
      <div className="media-work" aria-live="polite">
        <span data-testid="media-stage">
          {t(work.label)} {work.value !== null && `${Math.round(work.value * 100)}%`}
        </span>
        <progress max={1} value={work.value ?? undefined} aria-label={t(work.label)} />
        <button type="button" className="btn btn-small media-cancel" onClick={cancel}>
          {t('Cancel')}
        </button>
      </div>
    );
  }
  if (!problem) return null;
  return (
    <div className={problem.text === 'Stopped' ? 'hint' : 'error'} role="status" data-testid="media-problem">
      {t(problem.text)}
      {problem.detail && (
        <details>
          <summary>{t('Details')}</summary>
          <code>{problem.detail}</code>
        </details>
      )}
    </div>
  );
}

/** Download, or use the result anywhere in the app without saving it first. */
export function ResultActions({ image, use }: { image: SourceImage; use: TextKey }) {
  const t = useT();
  const go = (mode?: AppMode, tab?: 'fractals' | 'styles') => () => {
    sendTo(image, mode);
    if (tab) useUi.getState().set({ backgroundTab: tab });
  };
  return (
    <section className="panel-section media-actions" data-testid="media-actions">
      <button type="button" className="btn btn-accent media-download" onClick={() => downloadBlob(image.original, image.name)}>
        {t('Download')}
      </button>
      <button type="button" className="btn media-use" onClick={go()}>
        {t(use)}
      </button>
      <h2>{t('Send to')}</h2>
      <div className="media-send">
        <button type="button" className="btn btn-small" data-to="editor" onClick={go('editor')}>
          {t('Editor and effects')}
        </button>
        <button type="button" className="btn btn-small" data-to="gif" onClick={go('gif')}>
          {t('GIF Effects')}
        </button>
        <button type="button" className="btn btn-small" data-to="fractals" onClick={go('backgrounds', 'fractals')}>
          {t('Fractals')}
        </button>
        <button type="button" className="btn btn-small" data-to="styles" onClick={go('backgrounds', 'styles')}>
          {t('Backgrounds')}
        </button>
        <button
          type="button"
          className="btn btn-small"
          data-to="convert"
          onClick={() => {
            go('media')();
            useMedia.getState().set({ tab: 'convert' });
          }}
        >
          {t('Converter')}
        </button>
      </div>
    </section>
  );
}

export function useObjectUrl(blob: Blob | null): string | null {
  const [made, setMade] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    // The address lives exactly as long as this effect
    setMade({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return made && made.blob === blob ? made.url : null;
}

export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  blank,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  blank?: string;
}) {
  return (
    <label className="bg-field gif-number">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value || (blank === undefined ? 0 : '')}
        placeholder={blank}
        aria-label={label}
        onChange={(e) => onChange(Math.min(max, Math.max(0, Number(e.target.value) || 0)))}
      />
    </label>
  );
}
