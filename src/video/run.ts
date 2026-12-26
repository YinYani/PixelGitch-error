import { downloadBlob, titledFilename } from '../engine/export';
import { STAGE_LABELS } from '../components/media/stages';
import { Cancelled } from '../media/ffmpeg';
import { pixelsToPng } from '../media/image';
import { problemOf } from '../media/problems';
import { useQueue } from '../store/queue';
import { currentComp, useVideo, type ExportState } from '../store/video';
import { exportComp, FrameMaker } from './export';
import { findComp, newId } from './model';

let work: AbortController | null = null;

/**
 * Saves the open composition as it is at this moment; it may be edited meanwhile.
 * While another one is being saved, it waits for its turn.
 */
export function startExport(): void {
  const { project, compId, exportSettings } = useVideo.getState();
  const queue = useQueue.getState();
  // A list of one that is over tells nothing new.
  if (!work) queue.clear();
  queue.add({ id: newId(), name: currentComp(useVideo.getState()).name, project, compId, settings: exportSettings, status: 'waiting' });
  if (!work) void runNext();
}

async function runNext(): Promise<void> {
  const item = useQueue.getState().items.find((x) => x.status === 'waiting');
  const comp = item && findComp(item.project, item.compId);
  if (!item || !comp) return;
  const mine = (work = new AbortController());
  const { set } = useVideo.getState();
  const { change } = useQueue.getState();
  change(item.id, { status: 'busy' });
  set({ playing: false, exporting: { status: 'busy', label: 'Drawing frames', value: 0 } });
  const began = performance.now();
  let over: ExportState;
  try {
    const result = await exportComp(item.project, comp, item.settings, mine.signal, {
      frames: (done, all) => {
        const spent = (performance.now() - began) / 1000;
        const left = spent > 2 ? (spent / done) * (all - done) : undefined;
        set({ exporting: { status: 'busy', label: 'Drawing frames', value: done / all, detail: `${done}/${all}`, left } });
      },
      ffmpeg: (stage, value) =>
        set({ exporting: { status: 'busy', label: stage === 'work' ? 'Putting the file together' : STAGE_LABELS[stage], value } }),
    });
    const name = titledFilename(comp.name, result.format);
    downloadBlob(result.blob, name);
    over = { status: 'done', result, name };
    change(item.id, { status: 'done' });
  } catch (err) {
    const { text, detail } = problemOf(mine.signal.aborted ? new Cancelled() : err);
    over = { status: 'failed', text, detail };
    change(item.id, mine.signal.aborted ? { status: 'stopped' } : { status: 'failed', text });
  }
  work = null;
  // Between two of them nothing else may begin, so the state stays busy.
  if (useQueue.getState().items.some((x) => x.status === 'waiting')) void runNext();
  else set({ exporting: over });
}

export const cancelExport = () => work?.abort();

/** The frame under the playhead at full size, with its transparency. */
export async function saveFrame(): Promise<void> {
  const { project, frame } = useVideo.getState();
  const comp = currentComp(useVideo.getState());
  const maker = new FrameMaker(project, comp, comp.width, comp.height, true);
  try {
    const { ctx, done } = await maker.begin(frame);
    await done;
    const img = ctx.getImageData(0, 0, comp.width, comp.height);
    downloadBlob(await pixelsToPng(img), titledFilename(`${comp.name}-${frame}`, 'png'));
  } finally {
    maker.close();
  }
}
