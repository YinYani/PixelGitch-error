import type { View } from '../../store/video';
import { fontFile, isFontThere, restoreFont } from '../fonts';
import { mediaOf, releaseMedia, restoreMedia } from '../media';
import { GENERIC } from '../textLayout';
import type { Project } from '../model';

/** A project together with the files it needs, wherever it is kept. */

export interface FontRef {
  /** How the texts of the project call it. */
  name: string;
  id: string;
}

/** What is written about a project; the files lie apart, by the ids of the assets and fonts. */
export interface Record {
  id: string;
  name: string;
  /** When it was saved. */
  at: number;
  project: Project;
  view: View;
  fonts: FontRef[];
}

/** One file, the way it is kept. */
export interface Piece {
  blob: Blob;
  small?: Blob;
}

const fontNames = (p: Project) => new Set(p.comps.flatMap((c) => c.layers.flatMap((l) => l.text?.font ?? [])));

export const fontsOf = (p: Project): FontRef[] => [...fontNames(p)].flatMap((name) => ({ name, id: fontFile(name)?.id ?? '' })).filter((f) => f.id);
/** Fonts of the computer that a project uses: they do not travel with it. */
export const systemFonts = (p: Project): string[] => [...fontNames(p)].filter((name) => !fontFile(name) && !GENERIC.includes(name));

/** The files of a project that are in the memory of the page, by their ids. */
export function piecesOf(p: Project, fonts: readonly FontRef[]): Map<string, Piece> {
  const pieces = new Map<string, Piece>();
  for (const { id } of p.assets) {
    const file = mediaOf(id);
    if (file) pieces.set(id, { blob: file.blob, small: file.small });
  }
  for (const { name, id } of fonts) pieces.set(id, { blob: fontFile(name)!.blob });
  return pieces;
}

export interface Opened {
  project: Project;
  /** Files that are not there or cannot be read. */
  lost: string[];
  /** Fonts this device does not have. */
  strange: string[];
}

/** Loads the files of a project into the page. The files of the project before stay until `releaseMedia`. */
export async function openBundle(rec: Pick<Record, 'project' | 'fonts'>, read: (id: string) => Promise<Piece | undefined>, on: (share: number) => void): Promise<Opened> {
  const lost: string[] = [];
  const renamed = new Map<string, string>();
  const jobs: (() => Promise<void>)[] = [
    ...rec.fonts.map(({ name, id }) => async () => {
      const piece = await read(id);
      if (piece) renamed.set(name, await restoreFont(name, { id, blob: piece.blob }));
    }),
    ...rec.project.assets.map((asset) => async () => {
      try {
        const piece = await read(asset.id);
        if (!piece) throw new Error('lost');
        await restoreMedia(asset, piece.blob, piece.small);
      } catch {
        lost.push(asset.name);
      }
    }),
  ];
  const all = jobs.length;
  let done = 0;
  // Large pictures are decoded here, so only a few at a time.
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let job; (job = jobs.shift()); on(++done / all)) await job().catch(() => {});
    }),
  );
  let { project } = rec;
  if ([...renamed].some(([a, b]) => a !== b)) {
    const comps = project.comps.map((c) => ({
      ...c,
      layers: c.layers.map((l) => (l.text && renamed.has(l.text.font) ? { ...l, text: { ...l.text, font: renamed.get(l.text.font)! } } : l)),
    }));
    project = { ...project, comps };
  }
  return { project, lost, strange: [...fontNames(project)].filter((name) => !isFontThere(name)) };
}

export const forgetOthers = (p: Project) => releaseMedia(new Set(p.assets.map((a) => a.id)));
