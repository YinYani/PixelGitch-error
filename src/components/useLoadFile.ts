import { useCallback } from 'react';
import { isAcceptedFile } from '../engine/source';
import { openImage, sendTo } from '../media/image';
import { usePictures } from '../store/pictures';
import { useUi } from '../store/ui';

let latest = 0;

/** Opens the first file; the others join the set of pictures. */
export function useLoadFile() {
  return useCallback(async (chosen: File | FileList | readonly File[] | undefined | null) => {
    const set = useUi.getState().set;
    if (!chosen) return;
    const files = chosen instanceof File ? [chosen] : [...chosen];
    if (!files.length) return;
    const good = files.filter(isAcceptedFile);
    if (!good.length) {
      set({ loadError: 'Please choose a picture: PNG, JPG, WebP, AVIF, GIF, TIFF or BMP.' });
      return;
    }
    const mine = ++latest;
    let bad = files.length - good.length;
    let after: string | undefined;
    let shown = false;
    for (const file of good) {
      try {
        const source = await openImage(file, file.name);
        if (!shown) {
          shown = true;
          if (mine !== latest) return;
          await sendTo(source);
          after = usePictures.getState().current ?? undefined;
        } else after = await usePictures.getState().remember(source, after);
      } catch {
        bad++;
      }
    }
    if (bad && mine === latest)
      set({ loadError: good.length > 1 || shown ? 'Some files could not be read as images.' : 'This file could not be read as an image.' });
  }, []);
}
