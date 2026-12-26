import { valueKeys, type Composition, type Key, type Layer, type ValueKey } from '../../video/model';

/** One animated value of a selected layer: a row of the timeline. */
export interface KeyRow {
  id: string;
  layer: Layer;
  value: ValueKey;
  keys: readonly Key[];
}

export const keyRows = (comp: Composition, selected: readonly string[]): KeyRow[] =>
  comp.layers
    .filter((l) => selected.includes(l.id))
    .flatMap((layer) =>
      valueKeys(layer).flatMap((value) => {
        const keys = layer.keys?.[value];
        return keys ? [{ id: `${layer.id}/${value}`, layer, value, keys }] : [];
      }),
    );
