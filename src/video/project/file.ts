import type { View } from '../../store/video';
import type { FontRef, Piece, Record } from './bundle';

/**
 * The project file of PixelGitch, *.pgvideo: eight letters, the length of the description,
 * the description itself as JSON, and then all the files one after another as they are.
 * Nothing is read into memory as a whole, so the size of the videos does not matter.
 */

export const PROJECT_EXTENSION = 'pgvideo';
const MAGIC = 'PGVIDEO1';
const VERSION = 1;
const HEAD = MAGIC.length + 4;
/** A description longer than this is not one. */
const MOST_TEXT = 256 * 1024 * 1024;

interface Entry {
  id: string;
  type: string;
  size: number;
  /** Bytes of the small picture that follows it. */
  small: number;
}
interface Head {
  format: 'pixelgitch-video';
  version: number;
  name: string;
  project: unknown;
  view: View;
  fonts: FontRef[];
  files: Entry[];
}

export type FileFault = 'not-project' | 'newer' | 'cut';
export class ProjectFileError extends Error {
  constructor(readonly fault: FileFault) {
    super(fault);
  }
}

export const isProjectFile = (file: File) => file.name.toLowerCase().endsWith(`.${PROJECT_EXTENSION}`);

export function packProject(rec: Pick<Record, 'name' | 'project' | 'view' | 'fonts'>, pieces: ReadonlyMap<string, Piece>): Blob {
  const files = [...pieces].map(([id, { blob, small }]): Entry => ({ id, type: blob.type, size: blob.size, small: small?.size ?? 0 }));
  const { name, project, view, fonts } = rec;
  const head: Head = { format: 'pixelgitch-video', version: VERSION, name, project, view, fonts, files };
  const text = new TextEncoder().encode(JSON.stringify(head));
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, text.byteLength, true);
  const data = [...pieces.values()].flatMap(({ blob, small }) => (small ? [blob, small] : [blob]));
  return new Blob([MAGIC, size.buffer, text, ...data], { type: 'application/octet-stream' });
}

const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** Takes a file apart; the project inside is still unchecked. */
export async function unpackProject(file: Blob): Promise<Omit<Head, 'files' | 'format' | 'version'> & { pieces: Map<string, Piece> }> {
  const start = new DataView(await file.slice(0, HEAD).arrayBuffer());
  const magic = Array.from({ length: Math.min(MAGIC.length, start.byteLength) }, (_, i) => String.fromCharCode(start.getUint8(i))).join('');
  // The last letter is the version of the container.
  if (magic.slice(0, -1) !== MAGIC.slice(0, -1) || start.byteLength < HEAD) throw new ProjectFileError('not-project');
  if (magic !== MAGIC) throw new ProjectFileError('newer');
  const length = start.getUint32(MAGIC.length, true);
  if (length > MOST_TEXT) throw new ProjectFileError('not-project');
  if (HEAD + length > file.size) throw new ProjectFileError('cut');
  let head: Head;
  try {
    head = JSON.parse(await file.slice(HEAD, HEAD + length).text()) as Head;
  } catch {
    throw new ProjectFileError('not-project');
  }
  if (head?.format !== 'pixelgitch-video' || !Array.isArray(head.files)) throw new ProjectFileError('not-project');
  if (!(head.version <= VERSION)) throw new ProjectFileError('newer');
  const pieces = new Map<string, Piece>();
  let at = HEAD + length;
  for (const entry of head.files) {
    if (typeof entry?.id !== 'string' || !isCount(entry.size) || !isCount(entry.small)) throw new ProjectFileError('not-project');
    const take = (size: number, type: string) => file.slice(at, (at += size), type);
    const blob = take(entry.size, typeof entry.type === 'string' ? entry.type : '');
    pieces.set(entry.id, { blob, small: entry.small ? take(entry.small, 'image/png') : undefined });
  }
  if (at > file.size) throw new ProjectFileError('cut');
  const fonts = (Array.isArray(head.fonts) ? head.fonts : []).filter((f) => typeof f?.name === 'string' && typeof f.id === 'string');
  return { name: typeof head.name === 'string' ? head.name : '', project: head.project, view: head.view, fonts, pieces };
}
