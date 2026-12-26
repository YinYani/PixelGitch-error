import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Cancelled } from '../../media/ffmpeg';
import { problemOf } from '../../media/problems';
import { useProjects } from '../../store/projects';
import { useVideo, type SideTab } from '../../store/video';
import { importFile, NotMedia } from '../../video/media';
import { isProjectFile } from '../../video/project/file';
import { useWork } from '../media/shared';
import { STAGE_LABELS } from '../media/stages';
import { Tabs } from '../Tabs';
import { CompPanel } from './CompPanel';
import { ExportPanel } from './ExportPanel';
import { LayerPanel } from './LayerPanel';
import { MixerPanel } from './MixerPanel';
import { Library } from './Library';
import { Timeline } from './Timeline';
import { onKey } from './keys';
import { Viewer } from './Viewer';

/** Height of the timeline, px. */
const LOWEST = 150;
const START_HEIGHT = 270;

/** Where dropped files go; without a place they only join the library. */
export type Place = { frame: number; trackId?: string };
export type AddFiles = (files: FileList | File[], place?: Place) => void;

const SIDES: { id: SideTab; label: 'Layer' | 'Composition' | 'Sound' | 'Export' }[] = [
  { id: 'layer', label: 'Layer' },
  { id: 'comp', label: 'Composition' },
  { id: 'sound', label: 'Sound' },
  { id: 'export', label: 'Export' },
];

export default function VideoStudio() {
  const t = useT();
  const side = useVideo((s) => s.side);
  const set = useVideo((s) => s.set);
  const work = useWork();
  const opening = useProjects((s) => s.busy?.label === 'Opening');
  const [notes, setNotes] = useState<string[]>([]);
  const [height, setHeight] = useState(START_HEIGHT);
  const root = useRef<HTMLElement>(null);

  const addFiles: AddFiles = (list, place) => {
    const files = [...list];
    if (!files.length || work.work || useProjects.getState().busy) return;
    const saved = files.find(isProjectFile);
    if (saved) return void useProjects.getState().importFile(saved);
    setNotes([]);
    void work.run(async (signal, show) => {
      let at = place;
      for (const file of files) {
        show({ label: 'Opening', value: null, detail: file.name });
        try {
          const { asset, still } = await importFile(file, signal, {
            progress: (stage, value) =>
              show(
                stage === 'work'
                  ? { label: 'Making a copy this browser can play', value, detail: file.name }
                  : { label: STAGE_LABELS[stage], value },
              ),
          });
          if (signal.aborted) throw new Cancelled();
          useVideo.getState().addAsset(asset);
          if (still) setNotes((n) => [...n, `${file.name}: ${t('Only the first frame was loaded, the source animation is not carried over.')}`]);
          if (at) {
            useVideo.getState().place({ assetId: asset.id }, at);
            at = { frame: at.frame };
          }
        } catch (err) {
          if (signal.aborted || err instanceof Cancelled) throw err;
          const { text, detail } = err instanceof NotMedia ? { text: 'This file cannot be opened.' as const, detail: '' } : problemOf(err);
          setNotes((n) => [...n, `${file.name}: ${t(text)}${detail ? ` ${detail}` : ''}`]);
        }
      }
    });
  };

  useEffect(() => {
    void useProjects.getState().begin();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      useVideo.getState().set({ playing: false });
    };
  }, []);

  const resize = (down: React.PointerEvent<HTMLDivElement>) => {
    const from = height;
    const most = (root.current?.clientHeight ?? 800) - 220;
    const bar = down.currentTarget;
    bar.setPointerCapture(down.pointerId);
    const move = (e: PointerEvent) => setHeight(Math.max(LOWEST, Math.min(most, from + down.clientY - e.clientY)));
    bar.addEventListener('pointermove', move);
    bar.addEventListener('lostpointercapture', () => bar.removeEventListener('pointermove', move), { once: true });
  };

  return (
    <main ref={root} inert={opening} aria-busy={opening} className="video-studio" data-testid="video-studio" style={{ '--timeline': `${height}px` } as React.CSSProperties}>
      <Library addFiles={addFiles} work={work} notes={notes} />
      <Viewer addFiles={addFiles} />
      <aside className="panel video-side">
        <Tabs
          className="bg-tabs"
          label={t('Settings')}
          data="side"
          value={side}
          items={SIDES.map((x) => ({ id: x.id, label: t(x.label) }))}
          onChange={(next) => set({ side: next })}
        />
        {side === 'layer' ? <LayerPanel /> : side === 'comp' ? <CompPanel /> : side === 'sound' ? <MixerPanel /> : <ExportPanel />}
      </aside>
      <div className="video-resize" onPointerDown={resize} title={t('Drag to change the height')} />
      <Timeline addFiles={addFiles} />
    </main>
  );
}
