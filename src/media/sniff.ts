/** Reads the first bytes of a picture: the real format, colour depth, and whether it moves. */

export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'gif' | 'tiff' | 'bmp';

interface Sniffed {
  format: ImageFormat;
  /** Bits per colour channel. */
  bitDepth: number;
  animated: boolean;
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

function sniffPng(b: Uint8Array): Sniffed {
  let animated = false;
  for (let at = 8; at + 8 <= b.length; at += 12 + u32(b, at)) {
    const type = ascii(b, at + 4, 4);
    if (type === 'acTL') animated = true;
    if (type === 'acTL' || type === 'IDAT') break;
  }
  return { format: 'png', bitDepth: b[24] === 16 ? 16 : 8, animated };
}

/** Image blocks of a GIF; an incomplete file gives those that are there. */
function gifFrames(b: Uint8Array): number {
  const table = (flags: number) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  let at = 13 + table(b[10]);
  let frames = 0;
  const skipBlocks = () => {
    while (at < b.length && b[at]) at += b[at] + 1;
    at++;
  };
  while (at < b.length) {
    const marker = b[at++];
    if (marker === 0x21) {
      at++;
      skipBlocks();
    } else if (marker === 0x2c) {
      frames++;
      at += 9 + table(b[at + 8]) + 1;
      skipBlocks();
    } else break;
  }
  return frames;
}

/** Frames really present in a GIF, PNG or WebP file; other formats are not counted here. */
export function countFrames(b: Uint8Array): number {
  const format = sniff(b)?.format;
  if (format === 'gif') return gifFrames(b);
  let n = 0;
  if (format === 'png') {
    for (let at = 8; at + 8 <= b.length; at += 12 + u32(b, at)) if (ascii(b, at + 4, 4) === 'fcTL') n++;
  } else if (format === 'webp') {
    const size = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24);
    for (let at = 12; at + 8 <= b.length; at += 8 + ((size(at + 4) + 1) & ~1)) if (ascii(b, at, 4) === 'ANMF') n++;
  }
  return Math.max(1, n);
}

function tiffDepth(b: Uint8Array): number {
  const little = b[0] === 0x49;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const dir = v.getUint32(4, little);
  if (dir + 2 > b.length) return 8;
  const n = v.getUint16(dir, little);
  for (let i = 0; i < n; i++) {
    const at = dir + 2 + i * 12;
    if (at + 12 > b.length) break;
    if (v.getUint16(at, little) !== 258) continue;
    if (v.getUint32(at + 4, little) <= 2) return v.getUint16(at + 8, little);
    const far = v.getUint32(at + 8, little);
    return far + 2 <= b.length ? v.getUint16(far, little) : 8;
  }
  return 8;
}

/** null = not a picture this app can read. */
export function sniff(b: Uint8Array): Sniffed | null {
  if (b.length < 14) return null;
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return sniffPng(b);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { format: 'jpeg', bitDepth: 8, animated: false };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    return { format: 'webp', bitDepth: 8, animated: ascii(b, 12, 4) === 'VP8X' && (b[20] & 2) !== 0 };
  }
  if (ascii(b, 0, 4) === 'GIF8') return { format: 'gif', bitDepth: 8, animated: gifFrames(b) > 1 };
  if (ascii(b, 4, 4) === 'ftyp') {
    const brands = ascii(b, 8, Math.min(64, Math.max(0, u32(b, 0) - 8)));
    if (/avif|avis/.test(brands)) return { format: 'avif', bitDepth: 8, animated: brands.startsWith('avis') };
    return null;
  }
  const order = ascii(b, 0, 4);
  if (order === 'II*\0' || order === 'MM\0*') return { format: 'tiff', bitDepth: tiffDepth(b), animated: false };
  if (ascii(b, 0, 2) === 'BM') return { format: 'bmp', bitDepth: 8, animated: false };
  return null;
}
