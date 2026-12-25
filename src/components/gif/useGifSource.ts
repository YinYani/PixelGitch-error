import { useEffect, useMemo, useState } from 'react';
import { movingSource, stillSource, type GifSource } from '../../gif/source';
import { ownTiming, useGif } from '../../store/gif';
import { useUi } from '../../store/ui';

/** Taking a moving picture apart waits until its size stops changing. */
const DECODE_DELAY_MS = 250;

/** 'reading': a moving picture is being taken apart; 'lost': only its first frame could be read. */
export type Reading = 'ready' | 'reading' | 'lost';

/** The picture at the GIF size; the original file and image stay untouched. */
export function useGifSource(longSide: number): [GifSource | null, Reading] {
  const source = useUi((s) => s.source);
  const still = useMemo(() => (source ? stillSource(source, longSide) : null), [source, longSide]);
  const [moving, setMoving] = useState<{ of: GifSource; source: GifSource | null } | null>(null);
  useEffect(() => {
    if (!source?.animated || !still) return;
    let live = true;
    const timer = setTimeout(() => {
      movingSource(source, longSide, () => live).then(
        (made) => {
          if (!live) return;
          if (made && !useGif.getState().timed) {
            useGif.setState({ timed: true });
            useGif.getState().set(ownTiming(made));
          }
          setMoving({ of: still, source: made });
        },
        // The first frame stays.
        () => live && setMoving({ of: still, source: null }),
      );
    }, DECODE_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [source, still, longSide]);
  const done = moving && moving.of === still ? moving : null;
  return [done?.source ?? still, !source?.animated || done?.source ? 'ready' : done ? 'lost' : 'reading'];
}
