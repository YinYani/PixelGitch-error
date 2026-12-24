import { useState } from 'react';
import { useT } from '../../i18n';
import type { SourceImage } from '../../store/ui';

/** Original and result one over the other, with a movable border. */
export function CompareView({ before, after, busy }: { before: SourceImage; after: SourceImage | null; busy: boolean }) {
  const t = useT();
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState(0);
  const shown = after ?? before;
  const dpr = window.devicePixelRatio || 1;
  // 100% = one pixel of the result on one pixel of the screen.
  const size = zoom ? { width: (shown.width * zoom) / dpr, height: (shown.height * zoom) / dpr } : undefined;
  return (
    <div className="media-compare" data-testid="media-compare">
      <div className="media-view">
        <div className={`media-frame${zoom ? '' : ' is-fit'}${zoom >= 2 ? ' is-magnified' : ''}`} style={size}>
          <img src={before.image.src} alt={t('Original')} data-testid="media-before" />
          {after && (
            <>
              <img
                src={after.image.src}
                alt={t('Result')}
                data-testid="media-after"
                className={busy ? 'is-old' : ''}
                style={{ clipPath: `inset(0 0 0 ${split}%)` }}
              />
              <div className="divider" style={{ left: `${split}%` }} />
              <span className="tag tag-left">{t('Original')}</span>
              <span className="tag tag-right">{t('Result')}</span>
              <input
                type="range"
                className="media-split"
                min={0}
                max={100}
                step={0.5}
                value={split}
                aria-label={t('Split position')}
                onChange={(e) => setSplit(Number(e.target.value))}
              />
            </>
          )}
        </div>
      </div>
      <div className="media-zoom" role="group" aria-label={t('Zoom')}>
        {[0, 1, 2].map((z) => (
          <button
            key={z}
            type="button"
            className={`btn btn-small${zoom === z ? ' is-active' : ''}`}
            aria-pressed={zoom === z}
            onClick={() => setZoom(z)}
          >
            {z ? `${z * 100}%` : t('Fit')}
          </button>
        ))}
      </div>
    </div>
  );
}
