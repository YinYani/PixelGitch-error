import { useCallback, useEffect, useRef, useState } from 'react';
import type { Layer } from '../../gif/layers';
import { EMPTY, GifPreview, type PreviewState } from '../../gif/preview';
import type { GifSource } from '../../gif/source';
import { trimRange, useGif } from '../../store/gif';

export type FrameOf = (i: number, paused: boolean) => ImageData | undefined;

/** Keeps the loop in step with the settings; `at` is the frame of a paused player, or null. */
export function useGifPreview(
  source: GifSource | null,
  layers: Layer[],
  count: number,
  at: { current: number | null },
): [PreviewState, FrameOf] {
  const seed = useGif((s) => s.settings.seed);
  const [state, setState] = useState(EMPTY);
  const engine = useRef<GifPreview | null>(null);
  useEffect(() => {
    engine.current = new GifPreview(setState, () => at.current);
    return () => {
      engine.current?.close();
      engine.current = null;
    };
  }, [at]);
  const [first, end] = trimRange(useGif((s) => s.settings));
  useEffect(() => engine.current?.setCut(first / count, end / count), [first, end, count]);
  useEffect(() => engine.current?.update(source && { source, layers, seed, count }), [source, layers, seed, count]);
  const saving = useGif((s) => s.saving);
  useEffect(() => engine.current?.pause(saving), [saving]);
  const frame = useCallback<FrameOf>((i, paused) => engine.current?.frame(i, paused), []);
  return [state, frame];
}
