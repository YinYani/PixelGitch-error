import type { Img } from '../effects/types';
import { createImg } from '../effects/util';

/** Decoder for GIFs written by this app (full frames); used to verify every exported frame. */
interface DecodedGif {
  width: number;
  height: number;
  frames: Img[];
  /** Milliseconds. */
  delays: number[];
  /** null = plays once; 0 = loops forever. */
  loopCount: number | null;
}

export function decodeGif(bytes: Uint8Array): DecodedGif {
  let at = 0;
  const u8 = () => {
    if (at >= bytes.length) throw new Error('Truncated GIF');
    return bytes[at++];
  };
  const u16 = () => u8() | (u8() << 8);
  const text = (n: number) => String.fromCharCode(...Array.from({ length: n }, u8));
  const blocks = () => {
    const out: number[] = [];
    for (let n = u8(); n; n = u8()) for (let i = 0; i < n; i++) out.push(u8());
    return out;
  };
  const table = (flags: number) => (flags & 0x80 ? Array.from({ length: 2 << (flags & 7) }, () => [u8(), u8(), u8()]) : null);

  if (text(6) !== 'GIF89a') throw new Error('Not a GIF');
  const width = u16();
  const height = u16();
  const screenFlags = u8();
  at += 2;
  const global = table(screenFlags);
  const result: DecodedGif = { width, height, frames: [], delays: [], loopCount: null };
  let delay = 0;
  let transparent = -1;
  for (;;) {
    const marker = u8();
    if (marker === 0x3b) return result;
    if (marker === 0x21) {
      const label = u8();
      const data = blocks();
      if (label === 0xf9) {
        delay = (data[1] | (data[2] << 8)) * 10;
        transparent = data[0] & 1 ? data[3] : -1;
      } else if (label === 0xff && data.length >= 14) {
        result.loopCount = data[12] | (data[13] << 8);
      }
      continue;
    }
    if (marker !== 0x2c) throw new Error('Corrupt GIF block');
    at += 4;
    const w = u16();
    const h = u16();
    const flags = u8();
    const palette = table(flags) ?? global;
    if (!palette) throw new Error('GIF frame without a palette');
    const minSize = u8();
    const data = blocks();
    const frame = createImg(w, h);
    const indices = unlzw(data, minSize, w * h);
    for (let p = 0; p < w * h; p++) {
      const index = indices[p];
      if (index === transparent) continue;
      frame.data.set(palette[index], p * 4);
      frame.data[p * 4 + 3] = 255;
    }
    result.frames.push(frame);
    result.delays.push(delay);
  }
}

function unlzw(data: number[], minSize: number, pixels: number): Uint8Array {
  const clear = 1 << minSize;
  const out = new Uint8Array(pixels);
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  let width = minSize + 1;
  let next = clear + 2;
  let previous = -1;
  let first = 0;
  let buffer = 0;
  let bits = 0;
  let pos = 0;
  let written = 0;
  for (let i = 0; i < clear; i++) suffix[i] = i;
  for (;;) {
    while (bits < width) {
      if (pos >= data.length) throw new Error('Truncated LZW stream');
      buffer |= data[pos++] << bits;
      bits += 8;
    }
    const code = buffer & ((1 << width) - 1);
    buffer >>>= width;
    bits -= width;
    if (code === clear) {
      width = minSize + 1;
      next = clear + 2;
      previous = -1;
      continue;
    }
    if (code === clear + 1) break;
    if (code > next) throw new Error('Bad LZW code');
    let cursor = code;
    let top = 0;
    if (code === next) {
      stack[top++] = first;
      cursor = previous;
    }
    while (cursor >= clear) {
      stack[top++] = suffix[cursor];
      cursor = prefix[cursor];
    }
    first = cursor;
    stack[top++] = first;
    while (top) out[written++] = stack[--top];
    if (previous >= 0 && next < 4096) {
      prefix[next] = previous;
      suffix[next] = first;
      next++;
      if (next === 1 << width && width < 12) width++;
    }
    previous = code;
  }
  if (written !== pixels) throw new Error('GIF frame has the wrong size');
  return out;
}
