import type { DragEvent } from 'react';

const TYPE = 'application/x-pixelgitch-video';

export type Dragged = { assetId: string } | { compId: string };

/** Carries an asset or a composition from the library to the timeline. */
export const dragAsset = {
  start(e: DragEvent, what: Dragged): void {
    e.dataTransfer.setData(TYPE, JSON.stringify(what));
    e.dataTransfer.effectAllowed = 'copy';
  },
  read(e: DragEvent): Dragged | null {
    const text = e.dataTransfer.getData(TYPE);
    return text ? (JSON.parse(text) as Dragged) : null;
  },
};
