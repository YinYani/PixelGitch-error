import { createScene, judge, renderRows, type Scene, type SceneRequest } from './scene';

export type FractalTask =
  | { id: number; kind: 'judge'; scene: SceneRequest }
  | { id: number; kind: 'rows'; scene: SceneRequest; width: number; height: number; y0: number; y1: number };

export type FractalReply =
  | { id: number; kind: 'judge'; good: boolean; score: number }
  | { id: number; kind: 'rows'; rows: Uint8ClampedArray<ArrayBuffer>; recipe: Scene['recipe']; note: string; sceneKind: string }
  | { id: number; kind: 'error'; message: string };

interface Scope {
  onmessage: ((ev: MessageEvent<FractalTask>) => void) | null;
  postMessage: (msg: FractalReply, transfer?: Transferable[]) => void;
}
const scope = self as unknown as Scope;

let cached: { key: string; scene: Scene } | null = null;

scope.onmessage = ({ data: task }) => {
  try {
    if (task.kind === 'judge') {
      const { good, score } = judge(createScene(task.scene));
      scope.postMessage({ id: task.id, kind: 'judge', good, score });
      return;
    }
    // All bands of a picture share one scene, so its tables are built once per worker.
    const key = JSON.stringify(task.scene);
    if (cached?.key !== key) cached = { key, scene: createScene(task.scene) };
    const { scene } = cached;
    const rows = renderRows(scene, task.width, task.height, task.y0, task.y1);
    scope.postMessage({ id: task.id, kind: 'rows', rows, recipe: scene.recipe, note: scene.note, sceneKind: scene.kind }, [rows.buffer]);
  } catch (err) {
    scope.postMessage({ id: task.id, kind: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
