import { useState, type PointerEvent } from 'react';
import { useT } from '../../i18n';
import type { SourceImage } from '../../store/ui';
import { useZoom } from '../useZoom';

/** Original and result one over the other, with a movable border. */
export function CompareView({ before, after, busy }: { before: SourceImage; after: SourceImage | null; busy: boolean }) {
  const t = useT();
  const [split, setSplit] = useState(50);
  const shown = after ?? before;
  const dpr = window.devicePixelRatio || 1;
  // 100% = one pixel of the result on one pixel of the screen. The view is counted in pixels
  // of the original, so a result of another size does not move what is on the screen.
  const real = shown.width / before.width / dpr;
  const [zoomRef, zoom] = useZoom({
    size: { width: before.width, height: (before.width * shown.height) / shown.width },
    picture: before,
    min: (fit) => Math.min(fit, real),
    max: (fit) => Math.max(fit * 16, real * 8),
  });
  const percent = zoom.isFit ? 0 : zoom.scale / real;
  const dragBorder = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    setSplit(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)));
  };
  return (
    <div className="media-compare" data-testid="media-compare">
      <div ref={zoomRef} className={`media-view ${zoom.className}`}>
        <div className={`media-frame zoom-frame${percent >= 1.99 ? ' is-magnified' : ''}`} style={zoom.frame}>
          <img src={before.image.src} alt={t('Original')} data-testid="media-before" draggable={false} />
          {after && (
            <>
              <img
                src={after.image.src}
                alt={t('Result')}
                data-testid="media-after"
                draggable={false}
                className={busy ? 'is-old' : ''}
                style={{ clipPath: `inset(0 0 0 ${split}%)` }}
              />
              <div
                className="divider"
                style={{ left: `${split}%` }}
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={dragBorder}
              />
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
        {[0, 1, 2].map((z) => {
          const on = Math.abs(percent - z) < 0.005;
          return (
            <button
              key={z}
              type="button"
              className={`btn btn-small${on ? ' is-active' : ''}`}
              aria-pressed={on}
              onClick={() => (z ? zoom.zoomTo(z * real) : zoom.reset())}
            >
              {z ? `${z * 100}%` : t('Fit')}
            </button>
          );
        })}
      </div>
    </div>
  );
}
