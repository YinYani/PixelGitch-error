import { create } from 'zustand';
import { newId } from './model';
import { fontText, GENERIC, measurer } from './textLayout';

/** Fonts for text layers: those of the system and those opened from files. */

const COMMON = [
  'American Typewriter', 'Arial', 'Arial Black', 'Arial Narrow', 'Avenir Next', 'Bahnschrift', 'Baskerville', 'Bookman Old Style', 'Brush Script MT',
  'Calibri', 'Cambria', 'Candara', 'Century Gothic', 'Comic Sans MS', 'Consolas', 'Constantia', 'Copperplate', 'Corbel', 'Courier New', 'DejaVu Sans',
  'DejaVu Serif', 'Didot', 'Franklin Gothic Medium', 'Futura', 'Gabriola', 'Garamond', 'Georgia', 'Gill Sans', 'Helvetica Neue', 'Impact', 'Ink Free',
  'Liberation Sans', 'Lucida Console', 'Lucida Sans Unicode', 'Menlo', 'Noto Sans', 'Noto Serif', 'Optima', 'Palatino Linotype', 'Papyrus', 'Roboto',
  'Rockwell', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Sitka Text', 'Sylfaen', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Ubuntu', 'Verdana',
];
const SAMPLE = 'mmmWWWiiillliЖщю 0123';

function widthOf(font: string): number {
  const ctx = measurer();
  ctx.font = font;
  return ctx.measureText(SAMPLE).width;
}

/** A font that is not there gives the width of the one after it. */
const isThere = (name: string) => GENERIC.some((other) => widthOf(`72px "${name}", ${other}`) !== widthOf(`72px ${other}`));

/** Fonts opened from files: a saved project takes them along. */
export interface FontFile {
  id: string;
  blob: Blob;
}
const fontFiles = new Map<string, FontFile>();
export const fontFile = (name: string) => fontFiles.get(name);
export const isFontThere = (name: string) => GENERIC.includes(name) || fontFiles.has(name) || isThere(name);

interface FontState {
  names: string[];
  add: (names: readonly string[]) => void;
}

export const useFonts = create<FontState>((set, get) => ({
  names: [...COMMON.filter(isThere), ...GENERIC],
  add: (names) => {
    const all = new Set([...names, ...get().names.filter((x) => !GENERIC.includes(x))]);
    set({ names: [...[...all].sort((a, b) => a.localeCompare(b)), ...GENERIC] });
  },
}));

export const firstFont = () => ['Arial', 'Helvetica Neue', 'Roboto', 'Liberation Sans'].find((x) => useFonts.getState().names.includes(x)) ?? 'sans-serif';

/** Opens a font file and gives the name it can be used with. */
export async function openFont(file: File): Promise<string> {
  const plain = file.name.replace(/\.[^.]+$/, '').replace(/["\\,]/g, ' ').trim() || 'Font';
  const taken = useFonts.getState().names;
  let name = plain;
  for (let i = 2; taken.includes(name); i++) name = `${plain} ${i}`;
  await addFont(name, { id: newId(), blob: file });
  return name;
}

async function addFont(name: string, file: FontFile): Promise<void> {
  const face = new FontFace(name, await file.blob.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  fontFiles.set(name, file);
  useFonts.getState().add([name]);
}

/** A font that came with a project; gives the name it has now, for another file may already use its own. */
export async function restoreFont(name: string, file: FontFile): Promise<string> {
  let free = name;
  for (let i = 2; fontFiles.has(free); i++) {
    if (fontFiles.get(free)!.id === file.id) return free;
    free = `${name} ${i}`;
  }
  await addFont(free, file);
  return free;
}

type LocalFonts = { queryLocalFonts?: () => Promise<{ family: string }[]> };
export const canListFonts = () => typeof (window as LocalFonts).queryLocalFonts === 'function';

/** Every font of the computer; the browser asks for a permission first. False = it was not given. */
export async function listFonts(): Promise<boolean> {
  const found = await (window as LocalFonts).queryLocalFonts!().catch(() => []);
  useFonts.getState().add(found.map((x) => x.family));
  return found.length > 0;
}

/** Of several names for one look the usual one comes first. */
const WEIGHTS = [300, 200, 100, 600, 500, 900, 800];

/** Weights that look different in this font; plain and bold are always there, for the browser can make bold itself. */
export function weightsOf(font: string): number[] {
  const look = (weight: number) => widthOf(fontText(font, 72, weight, false));
  const found = new Map([400, 700].map((w) => [w, look(w)]));
  for (const w of WEIGHTS) if (![...found.values()].includes(look(w))) found.set(w, look(w));
  return [...found.keys()].sort((a, b) => a - b);
}
