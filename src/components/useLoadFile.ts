import { useCallback } from 'react';
import { isAcceptedFile } from '../engine/source';
import { openImage, sendTo } from '../media/image';
import { useUi } from '../store/ui';

let latest = 0;

export function useLoadFile() {
  return useCallback(async (file: File | undefined | null) => {
    const set = useUi.getState().set;
    if (!file) return;
    if (!isAcceptedFile(file)) {
      set({ loadError: 'Please choose a picture: PNG, JPG, WebP, AVIF, GIF, TIFF or BMP.' });
      return;
    }
    const mine = ++latest;
    try {
      const source = await openImage(file, file.name);
      if (mine === latest) sendTo(source);
    } catch {
      if (mine === latest) set({ loadError: 'This file could not be read as an image.' });
    }
  }, []);
}
