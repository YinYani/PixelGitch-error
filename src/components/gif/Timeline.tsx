import { useT } from '../../i18n';
import { trimRange, useGif } from '../../store/gif';

/** The timeline: the thumb in the middle moves through the frames, the ones at the ends cut the GIF. */
export function Timeline({
  index,
  count,
  disabled,
  onSeek,
}: {
  index: number;
  count: number;
  disabled: boolean;
  onSeek: (i: number) => void;
}) {
  const t = useT();
  const settings = useGif((s) => s.settings);
  const { set } = useGif.getState();
  const [first, end] = trimRange(settings);
  const share = (i: number) => `${(i / count) * 100}%`;
  return (
    <div className="gif-time">
      <div className="gif-trim">
        <div className="gif-trim-kept" style={{ left: share(first), right: share(count - end) }} />
        <input
          type="range"
          className="gif-trim-from"
          // Near the end both handles meet; the one that can still move stays on top.
          style={{ zIndex: first > count / 2 ? 1 : 0 }}
          min={0}
          max={count}
          value={first}
          disabled={disabled}
          aria-label={t('Cut the start')}
          title={t('Cut the start')}
          onChange={(e) => {
            const v = Math.min(end - 2, Number(e.target.value));
            set({ from: v / count });
            onSeek(v);
          }}
        />
        <input
          type="range"
          className="gif-trim-to"
          min={0}
          max={count}
          value={end}
          disabled={disabled}
          aria-label={t('Cut the end')}
          title={t('Cut the end')}
          onChange={(e) => {
            const v = Math.max(first + 2, Number(e.target.value));
            set({ to: v / count });
            onSeek(v - 1);
          }}
        />
      </div>
      <input
        type="range"
        className="gif-timeline"
        min={0}
        max={count - 1}
        value={index}
        disabled={disabled}
        aria-label={t('Timeline')}
        onChange={(e) => onSeek(Math.min(end - 1, Math.max(first, Number(e.target.value))))}
      />
    </div>
  );
}
