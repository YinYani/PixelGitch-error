import { currentComp, useVideo } from '../../../store/video';
import { isDrawn, SHAPE_PATH, type ShapeStyle, type TextStyle } from '../../../video/drawn';
import type { MaskPath } from '../../../video/mask';
import { changeForms, putForm } from '../../../video/maskEdit';
import { isLocked, type Layer } from '../../../video/model';

/** Changes the selected texts and shapes. */
export function changeDrawn(change: (l: Layer) => Layer, key?: string): void {
  const { selected, editComp } = useVideo.getState();
  const ids = new Set(selected);
  editComp(
    (c) => ({ ...c, layers: c.layers.map((l) => (ids.has(l.id) && isDrawn(l) && !isLocked(c, l) ? change(l) : l)) }),
    key && `drawn:${key}:${selected.join()}`,
  );
}

export const setText = (patch: Partial<TextStyle>) =>
  changeDrawn((l) => (l.text ? { ...l, text: { ...l.text, ...patch } } : l), Object.keys(patch).join());

export const setShape = (patch: Partial<ShapeStyle>, key = Object.keys(patch).join()) =>
  changeDrawn((l) => (l.shape ? { ...l, shape: { ...l.shape, ...patch } } : l), key);

/** Another form of a path at frame `at` of the layer; an animated one gets a key there. */
export const putShapePath = (path: MaskPath, at: number, key: string) => changeDrawn((l) => (l.shape ? putForm(l, SHAPE_PATH, path, at) : l), key);

/** The same change in every form of a path: all of them keep as many points. */
export const changeShapePaths = (change: (path: MaskPath) => MaskPath, key: string) =>
  changeDrawn((l) => (l.shape?.path ? changeForms(l, SHAPE_PATH, l.shape.path, change) : l), key);

/** What texts and shapes have in common. */
export function setPaints(patch: Partial<Pick<TextStyle, 'fill' | 'stroke' | 'shadow'>>): void {
  changeDrawn(
    (l) => ({ ...l, ...(l.text && { text: { ...l.text, ...patch } }), ...(l.shape && { shape: { ...l.shape, ...patch } }) }),
    Object.keys(patch).join(),
  );
}

/** Puts a new layer on the timeline, on top of the others. */
export const placeDrawn = (drawn: Parameters<ReturnType<typeof useVideo.getState>['place']>[0]) => {
  useVideo.getState().set({ playing: false });
  useVideo.getState().place(drawn);
};
export const openedComp = () => currentComp(useVideo.getState());
