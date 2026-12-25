/** Copies EXIF between files and writes DPI. Pixels are never touched. */

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
export const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const be32 = (v: number) => new Uint8Array([v >>> 24, v >>> 16, v >>> 8, v]);
export const le32 = (v: number) => new Uint8Array([v, v >>> 8, v >>> 16, v >>> 24]);

export type Bytes = Uint8Array<ArrayBuffer>;

export function join(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

let crcTable: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  let c = 0xffffffff;
  for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const EXIF_HEAD = 'Exif\0\0';

interface Segment {
  marker: number;
  start: number;
  end: number;
}

/** JPEG header segments up to the picture data. */
function jpegSegments(b: Uint8Array): Segment[] {
  const out: Segment[] = [];
  for (let at = 2; at + 4 <= b.length && b[at] === 0xff;) {
    const marker = b[at + 1];
    if (marker === 0xda) break;
    const end = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
    out.push({ marker, start: at, end });
    at = end;
  }
  return out;
}

export function* riffChunks(b: Uint8Array): Generator<{ type: string; start: number; size: number }> {
  for (let at = 12; at + 8 <= b.length;) {
    const size = u32le(b, at + 4);
    yield { type: ascii(b, at, 4), start: at, size };
    at += 8 + size + (size & 1);
  }
}

/** The TIFF-shaped EXIF block of a JPEG, PNG or WebP file. */
export function readExif(b: Uint8Array): Bytes | null {
  if (b[0] === 0xff && b[1] === 0xd8) {
    const seg = jpegSegments(b).find((s) => s.marker === 0xe1 && ascii(b, s.start + 4, 6) === EXIF_HEAD);
    return seg ? b.slice(seg.start + 10, seg.end) : null;
  }
  if (b[0] === 0x89) {
    for (let at = 8; at + 12 <= b.length; at += 12 + u32(b, at)) {
      if (ascii(b, at + 4, 4) === 'eXIf') return b.slice(at + 8, at + 8 + u32(b, at));
    }
    return null;
  }
  if (ascii(b, 8, 4) === 'WEBP') {
    for (const c of riffChunks(b)) {
      if (c.type !== 'EXIF') continue;
      const data = b.slice(c.start + 8, c.start + 8 + c.size);
      return ascii(data, 0, 6) === EXIF_HEAD ? data.slice(6) : data;
    }
  }
  return null;
}

/** The decoded pixels are already upright, so the copied EXIF must not turn them again. */
function uprightExif(exif: Uint8Array): Bytes {
  const out = exif.slice() as Bytes;
  if (out.length < 14) return out;
  const v = new DataView(out.buffer);
  const little = out[0] === 0x49;
  const dir = v.getUint32(4, little);
  if (dir + 2 > out.length) return out;
  const n = v.getUint16(dir, little);
  for (let i = 0; i < n && dir + 14 + i * 12 <= out.length; i++) {
    const at = dir + 2 + i * 12;
    if (v.getUint16(at, little) === 0x0112) v.setUint16(at + 8, 1, little);
  }
  return out;
}

const pngChunk = (type: string, data: Uint8Array) => {
  const body = join(bytes(type), data);
  return join(be32(data.length), body, be32(crc32(body)));
};

/** Puts chunks right after IHDR, replacing older ones of the same type. */
function pngInsert(b: Uint8Array, chunks: [string, Uint8Array][]): Bytes {
  const drop = new Set(chunks.map(([type]) => type));
  const parts: Uint8Array[] = [b.subarray(0, 33), ...chunks.map(([type, data]) => pngChunk(type, data))];
  for (let at = 33; at + 12 <= b.length;) {
    const end = at + 12 + u32(b, at);
    if (!drop.has(ascii(b, at + 4, 4))) parts.push(b.subarray(at, end));
    at = end;
  }
  return join(...parts);
}

interface FileInfo {
  exif?: Uint8Array | null;
  dpi?: number | null;
  /** Needed for WebP, whose extended header stores them. */
  width: number;
  height: number;
  alpha: boolean;
}

/** Which formats can carry the setting (the others silently could not, so the UI says so). */
export const CAN_DPI = ['png', 'jpeg', 'tiff'];
export const CAN_EXIF = ['png', 'jpeg', 'webp'];

export function writeInfo(b: Bytes, info: FileInfo): Bytes {
  const { exif, dpi } = info;
  if (!exif && !dpi) return b;
  if (b[0] === 0x89) {
    const chunks: [string, Uint8Array][] = [];
    if (dpi) chunks.push(['pHYs', join(be32(Math.round(dpi / 0.0254)), be32(Math.round(dpi / 0.0254)), new Uint8Array([1]))]);
    if (exif) chunks.push(['eXIf', uprightExif(exif)]);
    return pngInsert(b, chunks);
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    const isJfif = (s: Segment) => s.marker === 0xe0 && ascii(b, s.start + 4, 4) === 'JFIF';
    const jfif = jpegSegments(b).find(isJfif);
    const head = jfif
      ? b.slice(jfif.start, jfif.end)
      : new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    if (dpi) head.set([1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255], 11);
    const parts: Uint8Array[] = [b.subarray(0, 2), head];
    // A JPEG segment holds at most 64 KB.
    if (exif && exif.length + 8 <= 0xffff) {
      const n = exif.length + 8;
      parts.push(new Uint8Array([0xff, 0xe1, n >> 8, n & 255]), bytes(EXIF_HEAD), uprightExif(exif));
    }
    parts.push(b.subarray(jfif ? jfif.end : 2));
    return join(...parts);
  }
  if (exif && ascii(b, 8, 4) === 'WEBP') {
    const chunks = [...riffChunks(b)].filter((c) => c.type !== 'EXIF');
    const old = chunks.find((c) => c.type === 'VP8X');
    const x = old ? b.slice(old.start + 8, old.start + 18) : new Uint8Array(10);
    if (!old) {
      const w = info.width - 1;
      const h = info.height - 1;
      x.set([info.alpha ? 0x10 : 0, 0, 0, 0, w, w >> 8, w >> 16, h, h >> 8, h >> 16]);
    }
    x[0] |= 8;
    const riff = (type: string, data: Uint8Array) => join(bytes(type), le32(data.length), data, new Uint8Array(data.length & 1));
    const body = join(
      riff('VP8X', x),
      ...chunks.filter((c) => c.type !== 'VP8X').map((c) => riff(c.type, b.subarray(c.start + 8, c.start + 8 + c.size))),
      riff('EXIF', uprightExif(exif)),
    );
    return join(bytes('RIFF'), le32(body.length + 4), bytes('WEBP'), body);
  }
  return b;
}

/** An uncompressed ZIP: the files inside (PNG frames) are compressed already. */
export function zip(files: { name: string; data: Uint8Array }[]): Bytes {
  const le16 = (v: number) => new Uint8Array([v, v >>> 8]);
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let directory = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    const size = le32(f.data.length);
    // version, UTF-8 flag, stored, time, date (1980-01-01), crc, sizes, name length, extra length
    const shared = join(le16(20), le16(0x800), le16(0), le16(0), le16(0x21), le32(crc32(f.data)), size, size, le16(name.length), le16(0));
    const head = join(le32(0x04034b50), shared, name);
    const entry = join(le32(0x02014b50), le16(20), shared, le16(0), le16(0), le16(0), le32(0), le32(offset), name);
    local.push(head, f.data);
    central.push(entry);
    offset += head.length + f.data.length;
    directory += entry.length;
  }
  const count = le16(files.length);
  return join(...local, ...central, le32(0x06054b50), le16(0), le16(0), count, count, le32(directory), le32(offset), le16(0));
}
