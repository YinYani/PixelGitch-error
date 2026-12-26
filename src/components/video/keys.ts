import { useProjects } from '../../store/projects';
import { currentComp, useVideo } from '../../store/video';
import { keyRef } from '../../video/keys';
import { keyRows } from './keyRows';

const TYPING = 'input:not([type="range"], [type="checkbox"]), textarea, select';

/** Shortcuts of Video Studio. */
export function onKey(e: KeyboardEvent): void {
  const target = e.target as Element;
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
    e.preventDefault();
    const projects = useProjects.getState();
    if (e.shiftKey) projects.setNaming(true);
    else void projects.save();
    return;
  }
  if (e.defaultPrevented || target.closest?.(TYPING)) return;
  const s = useVideo.getState();
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const run = (action: () => void) => {
    e.preventDefault();
    action();
  };
  // The code of the key, so that shortcuts work with any keyboard layout.
  if (ctrl) {
    if (e.code === 'KeyZ') run(e.shiftKey ? s.redo : s.undo);
    else if (e.code === 'KeyY') run(s.redo);
    else if (e.code === 'KeyD') run(s.duplicate);
    else if (e.code === 'KeyG') run(() => s.group(!e.shiftKey));
    else if (e.code === 'KeyC' && s.keys.length) run(s.copyKeys);
    else if (e.code === 'KeyV' && s.copied.length) run(s.pasteKeys);
    else if (e.code === 'KeyA' && s.view !== 'layers')
      run(() => s.set({ keys: keyRows(currentComp(s), s.selected).flatMap((row) => row.keys.map((k) => keyRef(row.layer, row.value, k))) }));
    return;
  }
  if (e.altKey) return;
  const step = (by: number) =>
    run(() => {
      s.set({ playing: false });
      s.seek(s.frame + by);
    });
  if (key === ' ') {
    // A button reached with the keyboard is still pressed with Space.
    if (!target.matches?.('button:focus-visible, summary')) run(() => s.set({ playing: !s.playing }));
  } else if (/^(arrow|home|end|page)/.test(key) && target.matches?.('input[type="range"]')) return;
  else if (key === 'arrowleft') step(e.shiftKey ? -10 : -1);
  else if (key === 'arrowright') step(e.shiftKey ? 10 : 1);
  else if (key === 'home') step(-Infinity);
  else if (key === 'end') step(currentComp(s).length);
  else if (key === 'delete' || key === 'backspace') run(s.view === 'layers' ? s.remove : s.removeKeys);
  else if (e.code === 'KeyS') run(s.split);
  else if (e.code === 'KeyM') run(s.toggleMarker);
  else if (e.code === 'KeyJ') run(() => s.goToKey(-1));
  else if (e.code === 'KeyK') run(() => s.goToKey(1));
  else if (key === 'escape') {
    if (s.keys.length) s.set({ keys: [] });
    else s.select(null);
  }
}
