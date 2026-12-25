import type { ReactNode } from 'react';
import { useT, type TextKey } from '../../i18n';
import type { MovieFormat } from '../../media/enhanceMovie';
import type { EnhancedMovie } from '../../store/media';

/** Waiting longer than this is announced as long. */
const LONG_SECONDS = 120;

export const durationText = (t: ReturnType<typeof useT>, seconds: number) =>
  seconds < 90 ? `${Math.max(1, Math.round(seconds))} ${t('s')}` : `${Math.round(seconds / 60)} ${t('min')}`;

/** One of the two buttons: what it makes and why it may be off. */
export interface MovieChoice {
  /** null = one still picture. */
  frames: number | null;
  /** Time it will take, or null while it is not known. */
  seconds: number | null;
  /** Why it cannot be started, in plain words. */
  problem: TextKey | null;
  ready: boolean;
  /** Its result is on the screen. */
  done: boolean;
  onStart: () => void;
}

interface Props {
  /** Size of the result. */
  size: string;
  plain: MovieChoice;
  effects: MovieChoice;
  format: MovieFormat;
  /** Some enlargements do not fit into the memory. */
  sizesOff: boolean;
  /** A moving result is being made now. */
  moving: boolean;
  result: EnhancedMovie | null;
  /** Progress and problems. */
  status: ReactNode;
  onFormat: (format: MovieFormat) => void;
}

/** The two ways to improve a picture: without GIF Effects and with them. */
export function MoviePanel({ size, plain, effects, format, sizesOff, moving, result, status, onFormat }: Props) {
  const t = useT();
  const choice = (id: 'plain' | 'effects', label: TextKey, c: MovieChoice) => (
    <div className="media-choice" data-choice={id}>
      <button
        type="button"
        className="btn btn-accent media-movie-run"
        disabled={moving || !c.ready || c.done || !!c.problem}
        onClick={c.onStart}
      >
        {c.done && '✓ '}
        {t(label)}
      </button>
      {c.problem ? (
        <p className="media-warning" data-testid="movie-warning">
          {t(c.problem)}
        </p>
      ) : (
        <p className="hint" data-testid="movie-plan">
          {c.frames !== null && `${t('Frames')}: ${c.frames}, `}
          {size}
          {c.seconds !== null && `, ${t('about')} ${durationText(t, c.seconds)}`}
        </p>
      )}
      {!c.problem && c.seconds !== null && c.seconds > LONG_SECONDS && (
        <p className="media-warning" data-testid="movie-warning">
          {t('This will take long. Keep this tab open. A smaller increase or no AI is faster.')}
        </p>
      )}
    </div>
  );
  return (
    <section className="panel-section media-movie" data-testid="enhance-movie">
      <h2>{t('Result')}</h2>
      {!result && plain.frames !== null && (
        <p className="hint">{t('The picture shown is a sample: the first frame. Press the button to improve all frames.')}</p>
      )}
      {(plain.frames !== null || effects.frames !== null) && (
        <div className="media-formats" role="group" aria-label={t('Save as')}>
          {(['gif', 'webp'] as const).map((f) => (
            <button
              key={f}
              type="button"
              data-movie={f}
              disabled={moving}
              className={`btn btn-small${format === f ? ' is-active' : ''}`}
              aria-pressed={format === f}
              onClick={() => onFormat(f)}
            >
              {f === 'gif' ? 'GIF' : 'WebP'}
            </button>
          ))}
        </div>
      )}
      {sizesOff && (
        <p className="hint" data-testid="movie-sizes">
          {t('Some sizes are switched off: there is not enough memory for all frames.')}
        </p>
      )}
      {choice('plain', 'Without effects', plain)}
      {choice('effects', 'With GIF effects', effects)}
      {status}
      {result && (
        <p className="hint" data-testid="movie-result" data-frames={result.after.frames} data-ms={result.after.ms}>
          {t('Frames in the file')}: {result.after.frames}. {t('Length')}: {(result.after.ms / 1000).toFixed(2)} {t('s')}.
          {Math.abs(result.after.ms / result.wanted.ms - 1) > 0.05 && ` ${t('This format cannot repeat the speed exactly.')}`}
        </p>
      )}
    </section>
  );
}
