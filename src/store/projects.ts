import { create } from 'zustand';
import { downloadBlob } from '../engine/export';
import { RU, useLang, type TextKey } from '../i18n';
import { FrameMaker } from '../video/export';
import { newId, type Project } from '../video/model';
import { restoreLights } from '../video/light';
import { fontsOf, forgetOthers, openBundle, piecesOf, systemFonts, type Piece, type Record } from '../video/project/bundle';
import { readProject } from '../video/project/clean';
import { packProject, PROJECT_EXTENSION, ProjectFileError, unpackProject } from '../video/project/file';
import * as shelf from '../video/project/shelf';
import { mediaOf } from '../video/media';
import { emptyProject, EXPORT_START, useVideo, type View } from './video';

/** Which project is open, where it is kept, and the copy that is written down by itself. */

const AUTO_MS = 1000;
/** Changes that never pause are still written down after this time. */
const AUTO_MOST_MS = 8000;
/** A project that was open for so long did not break the page. */
const ALIVE_MS = 6000;
const TAB_KEY = 'pixelgitch-error.video-draft';
const THUMB = { width: 160, height: 90 };

const t = (key: TextKey) => (useLang.getState().lang === 'ru' ? RU[key] : key);

interface Note {
  text: TextKey;
  detail?: string;
  bad?: boolean;
}
/** A line in the list of projects. */
export interface Shown {
  id: string;
  name: string;
  at: number;
  bytes: number;
  /** Address of a small picture. */
  thumb?: string;
  /** An unsaved copy of a closed tab. */
  draft?: boolean;
}

interface ProjectsState {
  /** null = never saved. */
  id: string | null;
  name: string;
  /** The project as it was saved last; the same object as the open one = nothing to save. */
  clean: Project;
  cleanName: string;
  busy: { label: TextKey; value: number | null } | null;
  auto: 'idle' | 'writing' | 'done' | 'failed';
  /** Why the copy could not be written. */
  autoFault: Note | null;
  notes: Note[];
  list: Shown[];
  /** The field for a new name is open. */
  naming: boolean;
  rename: (name: string) => void;
  setNaming: (on: boolean) => void;
  save: () => Promise<void>;
  saveAs: (name: string) => Promise<void>;
  open: (item: Shown) => Promise<void>;
  startNew: () => Promise<void>;
  remove: (item: Shown) => Promise<void>;
  exportFile: () => Promise<void>;
  importFile: (file: File) => Promise<void>;
  /** Once, when the studio is opened: brings back what was open last. */
  begin: () => Promise<void>;
}

const usualName = () => t('My project');

/** What went wrong with the storage or a file, in plain words. */
function faultOf(err: unknown): Note {
  if (err instanceof ProjectFileError) {
    const text = ({ 'not-project': 'This is not a PixelGitch project.', newer: 'This project was made by a newer version of PixelGitch.', cut: 'The project file is not complete. Copy it again.' } as const)[err.fault];
    return { text, bad: true };
  }
  const name = err instanceof DOMException ? err.name : '';
  if (/quota/i.test(name) || /quota|disk|space/i.test(String(err)))
    return { text: 'There is no more room in the storage of the browser. Delete old projects below or save the project to a file.', bad: true };
  if (/NotReadable|NotFound/.test(name)) return { text: 'A source file was moved or changed on the disk and cannot be read any more. Add it again.', bad: true };
  return { text: 'The browser did not let the project be stored. Save it to a file.', detail: err instanceof Error ? err.message : String(err), bad: true };
}

const viewNow = (): View => {
  const { compId, frame, exportSettings } = useVideo.getState();
  return { compId, frame, exportSettings };
};
const record = (id: string): [Record, Map<string, Piece>] => {
  const { project } = useVideo.getState();
  const fonts = fontsOf(project);
  return [{ id, name: useProjects.getState().name, at: Date.now(), project, view: viewNow(), fonts }, piecesOf(project, fonts)];
};
const weigh = (pieces: ReadonlyMap<string, Piece>) => [...pieces.values()].reduce((n, { blob, small }) => n + blob.size + (small?.size ?? 0), 0);

export const isDirty = (s: ProjectsState, project: Project) => s.clean !== project || (s.id !== null && s.name !== s.cleanName);

/* The copy of this tab. */

let draftId: string = newId();
let timer: ReturnType<typeof setTimeout> | undefined;
let waitingSince = 0;
let writing: Promise<void> | null = null;
let again = false;
/** Nothing is written before the last copy was looked at, nor while another project is being opened. */
let still = true;

const lockName = (id: string) => `${TAB_KEY}:${id}`;
/** Marks a copy as used by this tab for as long as the page lives. False = another tab has it. */
function hold(id: string): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    navigator.locks
      .request(lockName(id), { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        return lock ? new Promise<void>(() => {}) : undefined;
      })
      .catch(() => resolve(true));
  });
}
async function heldByOthers(): Promise<Set<string>> {
  const { held = [] } = (await navigator.locks?.query()) ?? {};
  const prefix = lockName('');
  return new Set(held.flatMap(({ name }) => (name?.startsWith(prefix) ? name.slice(prefix.length) : [])));
}
const remember = (id: string) => {
  try {
    sessionStorage.setItem(TAB_KEY, id);
  } catch {
    // Then the newest copy is opened.
  }
};

const isEmpty = (p: Project) => !p.assets.length && p.comps.every((c) => !c.layers.length);

async function writeDraft(): Promise<void> {
  const { project } = useVideo.getState();
  const state = useProjects.getState();
  if (isEmpty(project) && project === state.clean && state.id === null) return shelf.drop('drafts', draftId);
  const [rec, pieces] = record(draftId);
  await shelf.keep('drafts', { ...rec, projectId: state.id, dirty: isDirty(state, project), tries: 0 }, pieces);
}

/** Writes the copy now; a wish that comes meanwhile is carried out after it. */
function flush(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  waitingSince = 0;
  if (still) return Promise.resolve();
  if (writing) {
    again = true;
    return writing;
  }
  useProjects.setState({ auto: 'writing' });
  writing = writeDraft()
    .then(
      () => useProjects.setState({ auto: 'done', autoFault: null }),
      (err) => useProjects.setState({ auto: 'failed', autoFault: faultOf(err) }),
    )
    .finally(() => {
      writing = null;
      if (again) {
        again = false;
        void flush();
      }
    });
  return writing;
}

function soon(): void {
  if (still) return;
  waitingSince ||= Date.now();
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), Math.max(0, Math.min(AUTO_MS, waitingSince + AUTO_MOST_MS - Date.now())));
}

/** Puts an opened project on the table. */
function show(project: Project, view: Partial<View> | undefined, about: Pick<ProjectsState, 'id' | 'name'>, dirty = false): void {
  const settings = { ...EXPORT_START, ...(view?.exportSettings as object | undefined) };
  useVideo.getState().load(project, { compId: view?.compId, frame: Math.max(0, Math.round(Number(view?.frame) || 0)), exportSettings: settings });
  useProjects.setState({ ...about, cleanName: about.name, clean: dirty ? emptyProject() : project });
}

const urls: string[] = [];
async function readList(): Promise<void> {
  const [saved, drafts, held] = await Promise.all([shelf.all('projects'), shelf.all('drafts'), heldByOthers()]);
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  const picture = (thumb?: Blob) => {
    if (!thumb) return undefined;
    urls.push(URL.createObjectURL(thumb));
    return urls.at(-1);
  };
  const lost = drafts.filter((d) => d.dirty && d.id !== draftId && !held.has(d.id));
  const list: Shown[] = [
    ...lost.map(({ id, name, at, project }) => ({ id, name, at, bytes: project.assets.reduce((n, a) => n + a.bytes, 0), draft: true })),
    ...saved.map(({ id, name, at, bytes, thumb }) => ({ id, name, at, bytes, thumb: picture(thumb) })),
  ];
  useProjects.setState({ list: list.sort((a, b) => b.at - a.at) });
}

/** The frame under the playhead, small, for the list. */
async function makeThumb(): Promise<Blob | undefined> {
  const { project, compId, frame } = useVideo.getState();
  const comp = project.comps.find((c) => c.id === compId);
  if (!comp?.layers.length) return undefined;
  const k = Math.min(THUMB.width / comp.width, THUMB.height / comp.height);
  const maker = new FrameMaker(project, comp, Math.max(1, Math.round(comp.width * k)), Math.max(1, Math.round(comp.height * k)), true);
  try {
    const { canvas, done } = await maker.begin(frame);
    await done;
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? undefined), 'image/png'));
  } catch {
    return undefined;
  } finally {
    maker.close();
  }
}

export const useProjects = create<ProjectsState>((set, get) => {
  /** One piece of work at a time; its trouble is told in plain words. */
  const work = async (label: TextKey, job: () => Promise<void>): Promise<void> => {
    if (get().busy) return;
    set({ busy: { label, value: null }, notes: [] });
    try {
      await job();
    } catch (err) {
      set({ notes: [...get().notes, faultOf(err)] });
    } finally {
      set({ busy: null });
    }
  };
  /** Work that puts another project in place of the open one. */
  const swap = async (job: () => Promise<void>): Promise<void> => {
    if (useVideo.getState().exporting.status === 'busy') return set({ notes: [{ text: 'Wait until the video is saved.', bad: true }] });
    if (isDirty(get(), useVideo.getState().project) && !window.confirm(t('Changes of this project are not saved. Go on without them?'))) return;
    useVideo.getState().set({ playing: false });
    await work('Opening', async () => {
      await writing;
      still = true;
      try {
        await job();
      } finally {
        still = false;
      }
      void flush();
    });
  };
  const load = async (rec: Record, read: (id: string) => Promise<Piece | undefined>, about: Pick<ProjectsState, 'id' | 'name'>, dirty = false) => {
    const project = readProject(rec.project);
    if (!project) throw new ProjectFileError('not-project');
    const opened = await openBundle({ project, fonts: rec.fonts }, read, (value) => set({ busy: { label: 'Opening', value } }));
    show(opened.project, rec.view, about, dirty);
    forgetOthers(opened.project);
    void restoreLights(opened.project);
    const notes: Note[] = [];
    if (opened.lost.length) notes.push({ text: 'These files could not be opened:', detail: opened.lost.join(', '), bad: true });
    if (opened.strange.length) notes.push({ text: 'This device does not have these fonts, texts look different:', detail: opened.strange.join(', '), bad: true });
    set({ notes: [...get().notes, ...notes] });
  };
  const write = async (id: string, name: string) => {
    // Otherwise the browser may throw everything away when the disk gets full.
    void navigator.storage?.persist?.().catch(() => {});
    set({ name });
    const [rec, pieces] = record(id);
    const thumb = await makeThumb();
    await shelf.keep('projects', { ...rec, bytes: weigh(pieces), thumb }, pieces);
    set({ id, clean: rec.project, cleanName: name, naming: false, notes: [{ text: 'Project saved' }] });
    void flush();
    await readList();
  };
  const clean = useVideo.getState().project;
  return {
    id: null,
    name: usualName(),
    clean,
    cleanName: '',
    busy: null,
    auto: 'idle',
    autoFault: null,
    notes: [],
    list: [],
    naming: false,
    rename: (name) => {
      set({ name });
      soon();
    },
    setNaming: (naming) => set({ naming }),
    save: () => work('Saving…', () => write(get().id ?? newId(), get().name.trim() || usualName())),
    saveAs: (name) => work('Saving…', () => write(newId(), name.trim() || usualName())),
    open: ({ id, draft }) =>
      swap(async () => {
        const rec = (await shelf.all(draft ? 'drafts' : 'projects')).find((r) => r.id === id);
        if (!rec) throw new Error('lost');
        await load(rec, shelf.readFile, { id: draft ? (rec as shelf.Draft).projectId : id, name: rec.name }, draft);
        if (draft) {
          // From now on it is the copy of this tab.
          await writeDraft();
          await shelf.drop('drafts', id);
          await readList();
        }
      }),
    startNew: () =>
      swap(async () => {
        const project = emptyProject();
        show(project, undefined, { id: null, name: usualName() });
        forgetOthers(project);
      }),
    remove: async ({ id, name, draft }) => {
      if (!window.confirm(`${t('Delete this project for good?')}\n${name}`)) return;
      await work('Working…', async () => {
        await shelf.drop(draft ? 'drafts' : 'projects', id);
        if (id === get().id) {
          // The open one stays on the table, but it is not kept any more.
          set({ id: null, clean: emptyProject() });
          await flush();
        }
        await shelf.tidy(await heldByOthers());
        await readList();
      });
    },
    exportFile: () =>
      work('Saving…', async () => {
        const [rec, pieces] = record('');
        for (const [id, piece] of pieces) {
          // A file from the disk may be gone; then the copy in the storage helps.
          const fine = await piece.blob.slice(0, 1).arrayBuffer().then(() => true, () => false);
          const copy = fine ? undefined : await shelf.readFile(id).catch(() => undefined);
          if (!fine && !copy) throw new DOMException('', 'NotReadableError');
          if (copy) pieces.set(id, copy);
        }
        const name = (rec.name.trim() || usualName()).replace(/[\\/:*?"<>|]/g, '_');
        downloadBlob(packProject(rec, pieces), `${name}.${PROJECT_EXTENSION}`);
        const fonts = systemFonts(rec.project);
        set({
          notes: [
            { text: 'The project file is saved. It holds all the sources.' },
            ...(fonts.length ? [{ text: 'Fonts of this computer are not in it. Another device needs them too:' as const, detail: fonts.join(', ') }] : []),
          ],
        });
      }),
    importFile: (file) =>
      swap(async () => {
        const { name, project: raw, view, fonts, pieces } = await unpackProject(file);
        const known = readProject(raw);
        if (!known) throw new ProjectFileError('not-project');
        // The same id with another file behind it would show the wrong picture.
        const ids = new Map<string, string>();
        for (const { id } of known.assets) {
          const size = pieces.get(id)?.blob.size;
          const mine = mediaOf(id)?.blob.size ?? (await shelf.readFile(id).catch(() => undefined))?.blob.size;
          if (mine !== undefined && mine !== size) ids.set(id, newId());
        }
        const now = (id: string) => ids.get(id) ?? id;
        const project: Project = ids.size
          ? {
              ...known,
              assets: known.assets.map((a) => ({ ...a, id: now(a.id) })),
              comps: known.comps.map((c) => ({ ...c, layers: c.layers.map((l) => (l.assetId ? { ...l, assetId: now(l.assetId) } : l)) })),
            }
          : known;
        const files = new Map([...pieces].map(([id, piece]) => [now(id), piece]));
        await load({ id: '', name, at: 0, project, view, fonts }, async (id) => files.get(id), { id: null, name: name || usualName() }, true);
      }),
    begin: () => (begun ??= begin()),
  };
});
let begun: Promise<void> | undefined;

/** The last copy that no other tab has, first of all the one of this tab before a reload. */
async function begin(): Promise<void> {
  const set = useProjects.setState;
  try {
    let mine: string | null = null;
    try {
      mine = sessionStorage.getItem(TAB_KEY);
    } catch {
      // Blocked: the newest copy will do.
    }
    const drafts = (await shelf.all('drafts')).sort((a, b) => Number(b.id === mine) - Number(a.id === mine) || b.at - a.at);
    let last: shelf.Draft | undefined;
    for (const d of drafts) {
      let free = await hold(d.id);
      // After a reload the page before may need a moment to let go.
      for (let i = 0; !free && d.id === mine && i < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        free = await hold(d.id);
      }
      if (!free) continue;
      last = d;
      break;
    }
    const { project } = useVideo.getState();
    if (last && isEmpty(project)) {
      draftId = last.id;
      if (last.tries >= 2) {
        // It has stopped the page before: only the user opens it now, and this tab begins a copy of its own.
        draftId = newId();
        await hold(draftId);
        set({ notes: [{ text: 'The last project did not open. It is in the list below.', bad: true }] });
      } else {
        await shelf.patch('drafts', last.id, { tries: last.tries + 1 });
        await bringBack(last);
        const id = last.id;
        setTimeout(() => void shelf.patch('drafts', id, { tries: 0 }).catch(() => {}), ALIVE_MS);
      }
    } else await hold(draftId);
    remember(draftId);
    await shelf.tidy(await heldByOthers()).catch(() => {});
    await readList();
  } catch (err) {
    set({ auto: 'failed', autoFault: faultOf(err) });
  } finally {
    still = false;
    set({ busy: null });
  }
  if (useVideo.getState().project !== useProjects.getState().clean) soon();
}

async function bringBack(draft: shelf.Draft): Promise<void> {
  const project = readProject(draft.project);
  if (!project) return;
  useProjects.setState({ busy: { label: 'Opening', value: null } });
  const { project: ready, lost, strange } = await openBundle({ project, fonts: draft.fonts }, shelf.readFile, (value) => useProjects.setState({ busy: { label: 'Opening', value } }));
  const saved = draft.projectId && (await shelf.all('projects')).some((p) => p.id === draft.projectId);
  show(ready, draft.view, { id: saved ? draft.projectId : null, name: draft.name }, draft.dirty || !saved);
  void restoreLights(ready);
  useProjects.setState({
    notes: [
      { text: draft.dirty ? 'Your work was brought back, with the changes you had not saved.' : 'The last project is open again.' },
      ...(lost.length ? [{ text: 'These files could not be opened:' as const, detail: lost.join(', '), bad: true }] : []),
      ...(strange.length ? [{ text: 'This device does not have these fonts, texts look different:' as const, detail: strange.join(', '), bad: true }] : []),
    ],
  });
}

if (typeof window !== 'undefined') {
  useVideo.subscribe((now, old) => {
    if (now.project !== old.project || now.compId !== old.compId || now.exportSettings !== old.exportSettings) soon();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !still) void flush();
  });
  window.addEventListener('pagehide', () => void (timer !== undefined && flush()));
  window.addEventListener('beforeunload', (e) => {
    const waits = timer !== undefined || writing !== null;
    if (timer !== undefined) void flush();
    // Only what is not written down yet would be lost.
    if ((waits || useProjects.getState().auto === 'failed') && !isEmpty(useVideo.getState().project)) e.preventDefault();
  });
}
