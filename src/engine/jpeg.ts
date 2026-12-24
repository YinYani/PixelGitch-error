import type { Img } from '../effects/types';
import type { Rng } from './glitchRng';
import { createImg } from '../effects/util';

/**
 * Baseline JPEG codec with glitch tools (pure TypeScript, no DOM).
 *
 * - `encodeJpeg`: baseline sequential DCT, 8-bit, 4:2:0, standard Huffman
 *   tables, JFIF APP0 — decodable by browsers, `createImageBitmap` and our own
 *   tolerant decoder.
 * - `decodeJpeg`: parses SOF0/SOF1 baseline JPEG (1 or 3 components, arbitrary
 *   integer sampling factors, restart intervals) and decodes entropy data.
 *   In tolerant mode damaged entropy streams are decoded with resync on invalid
 *   Huffman codes instead of throwing, which is what produces real JPEG glitches.
 * - `parseJpeg`: marker/structure parser with scan and DQT byte offsets.
 * - `mutateDqtTables`: deterministic changes of the quantisation tables.
 */

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57,
  50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

const JPEG_LUMA_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22,
  37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

const JPEG_CHROMA_QUANT = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

const DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_CHROMA_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125];
const AC_LUMA_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1,
  0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56,
  0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85,
  0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa,
  0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6,
  0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9,
  0xfa,
];

const AC_CHROMA_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119];
const AC_CHROMA_VALS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42,
  0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19,
  0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55,
  0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83,
  0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8,
  0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4,
  0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9,
  0xfa,
];

interface HuffmanSpec {
  bits: number[];
  vals: number[];
}

const STD_HUFFMAN: Record<'dcL' | 'acL' | 'dcC' | 'acC', HuffmanSpec> = {
  dcL: { bits: DC_LUMA_BITS, vals: DC_VALS },
  acL: { bits: AC_LUMA_BITS, vals: AC_LUMA_VALS },
  dcC: { bits: DC_CHROMA_BITS, vals: DC_VALS },
  acC: { bits: AC_CHROMA_BITS, vals: AC_CHROMA_VALS },
};

// Orthonormal 8×8 DCT matrix C[u*8+x] = alpha(u) cos((2x+1)uπ/16).
const COS = (() => {
  const c = new Float64Array(64);
  for (let u = 0; u < 8; u++) {
    const alpha = u === 0 ? Math.sqrt(1 / 8) : Math.sqrt(2 / 8);
    for (let x = 0; x < 8; x++) c[u * 8 + x] = alpha * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
  return c;
})();

function scaleQuant(base: readonly number[], quality: number): Uint8Array {
  const q = Math.max(1, Math.min(100, Number.isFinite(quality) ? quality : 82));
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const v = Math.floor((base[i] * scale + 50) / 100);
    out[i] = Math.max(1, Math.min(255, v));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Huffman code tables
// ---------------------------------------------------------------------------

interface HuffEncodeTable {
  codes: Int32Array; // indexed by symbol (0..255), -1 when absent
  lengths: Uint8Array;
  bits: Uint8Array;
  vals: Uint8Array;
}

interface HuffDecodeTable {
  bits: Uint8Array;
  vals: Uint8Array;
  minCode: Int32Array;
  maxCode: Int32Array;
  valPtr: Int32Array;
}

function buildEncodeTable(spec: HuffmanSpec): HuffEncodeTable {
  const codes = new Int32Array(256).fill(-1);
  const lengths = new Uint8Array(256);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const count = spec.bits[len - 1] ?? 0;
    for (let i = 0; i < count; i++) {
      const sym = spec.vals[k++];
      codes[sym] = code;
      lengths[sym] = len;
      code++;
    }
    code <<= 1;
  }
  return {
    codes,
    lengths,
    bits: Uint8Array.from(spec.bits),
    vals: Uint8Array.from(spec.vals),
  };
}

function buildDecodeTable(bits: ArrayLike<number>, vals: ArrayLike<number>): HuffDecodeTable {
  const b = new Uint8Array(16);
  const v = new Uint8Array(vals.length);
  for (let i = 0; i < 16; i++) b[i] = bits[i] ?? 0;
  for (let i = 0; i < vals.length; i++) v[i] = vals[i];
  const minCode = new Int32Array(17);
  const maxCode = new Int32Array(17).fill(-1);
  const valPtr = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const count = b[len - 1];
    if (count > 0) {
      valPtr[len] = k;
      minCode[len] = code;
      code += count;
      maxCode[len] = code - 1;
      k += count;
    }
    code <<= 1;
  }
  return { bits: b, vals: v, minCode, maxCode, valPtr };
}

const ENC = {
  dcL: buildEncodeTable(STD_HUFFMAN.dcL),
  acL: buildEncodeTable(STD_HUFFMAN.acL),
  dcC: buildEncodeTable(STD_HUFFMAN.dcC),
  acC: buildEncodeTable(STD_HUFFMAN.acC),
};

// ---------------------------------------------------------------------------
// Byte / bit writers
// ---------------------------------------------------------------------------

class ByteWriter {
  buf: Uint8Array;
  len = 0;
  constructor(initial = 4096) {
    this.buf = new Uint8Array(initial);
  }
  private ensure(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  u8(v: number): void {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
  }
  u16(v: number): void {
    this.ensure(2);
    this.buf[this.len++] = (v >> 8) & 0xff;
    this.buf[this.len++] = v & 0xff;
  }
  bytes(arr: ArrayLike<number>): void {
    this.ensure(arr.length);
    for (let i = 0; i < arr.length; i++) this.buf[this.len++] = arr[i] & 0xff;
  }
  finish(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

class BitWriter {
  private out: ByteWriter;
  private acc = 0;
  private bits = 0;
  constructor(out: ByteWriter) {
    this.out = out;
  }
  write(code: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((code >> i) & 1);
      this.bits++;
      if (this.bits === 8) {
        const b = this.acc & 0xff;
        this.out.u8(b);
        if (b === 0xff) this.out.u8(0x00); // byte stuffing
        this.acc = 0;
        this.bits = 0;
      }
    }
  }
  flush(): void {
    if (this.bits > 0) {
      // Pad remaining LSBs with ones.
      this.acc = (this.acc << (8 - this.bits)) | ((1 << (8 - this.bits)) - 1);
      const b = this.acc & 0xff;
      this.out.u8(b);
      if (b === 0xff) this.out.u8(0x00);
      this.acc = 0;
      this.bits = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Encoder
// ---------------------------------------------------------------------------

const BLOCK = new Float32Array(64);
const DCT_TMP = new Float64Array(64);
const DCT_OUT = new Float64Array(64);

function forwardDctQuantize(
  plane: Float32Array | Uint8Array,
  planeW: number,
  ox: number,
  oy: number,
  qZig: Uint8Array,
  coefZig: Int32Array,
): void {
  // Level shift + copy 8×8 block.
  for (let y = 0; y < 8; y++) {
    const row = (oy + y) * planeW + ox;
    for (let x = 0; x < 8; x++) BLOCK[y * 8 + x] = plane[row + x] - 128;
  }
  // Rows: TMP[u, x] = sum_y C[u, y] * BLOCK[y, x]
  for (let u = 0; u < 8; u++) {
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let y = 0; y < 8; y++) s += COS[u * 8 + y] * BLOCK[y * 8 + x];
      DCT_TMP[u * 8 + x] = s;
    }
  }
  // Columns: OUT[u, v] = sum_x TMP[u, x] * C[v, x]
  for (let u = 0; u < 8; u++) {
    for (let v = 0; v < 8; v++) {
      let s = 0;
      for (let x = 0; x < 8; x++) s += DCT_TMP[u * 8 + x] * COS[v * 8 + x];
      DCT_OUT[u * 8 + v] = s;
    }
  }
  for (let k = 0; k < 64; k++) {
    const idx = ZIGZAG[k];
    const q = qZig[k];
    coefZig[k] = Math.round(DCT_OUT[idx] / q);
  }
}

function bitLength(v: number): number {
  let a = v < 0 ? -v : v;
  let n = 0;
  while (a > 0) {
    a >>= 1;
    n++;
  }
  return n;
}

function writeAmplitude(bw: BitWriter, value: number, size: number): void {
  if (size === 0) return;
  let bits = value;
  if (value < 0) bits = value + (1 << size) - 1;
  bw.write(bits & ((1 << size) - 1), size);
}

interface EncState {
  pred: number;
}

function encodeBlock(
  bw: BitWriter,
  plane: Float32Array | Uint8Array,
  planeW: number,
  ox: number,
  oy: number,
  qZig: Uint8Array,
  dc: HuffEncodeTable,
  ac: HuffEncodeTable,
  state: EncState,
  coefZig: Int32Array,
): void {
  forwardDctQuantize(plane, planeW, ox, oy, qZig, coefZig);
  // DC: clamp to category 11 range, encode difference.
  let dcVal = coefZig[0];
  if (dcVal > 2047) dcVal = 2047;
  if (dcVal < -2048) dcVal = -2048;
  const diff = Math.max(-2047, Math.min(2047, dcVal - state.pred));
  state.pred = dcVal;
  const dcSize = bitLength(diff);
  bw.write(dc.codes[dcSize] ?? 0, dc.lengths[dcSize] ?? 0);
  writeAmplitude(bw, diff, dcSize);

  let run = 0;
  for (let k = 1; k < 64; k++) {
    let val = coefZig[k];
    if (val > 1023) val = 1023;
    if (val < -1023) val = -1023;
    if (val === 0) {
      run++;
      continue;
    }
    while (run >= 16) {
      bw.write(ac.codes[0xf0], ac.lengths[0xf0]);
      run -= 16;
    }
    const size = bitLength(val);
    const sym = (run << 4) | size;
    const code = ac.codes[sym];
    if (code < 0) {
      // Should never happen for |val| <= 1023 (size <= 10); skip defensively.
      run = 0;
      continue;
    }
    bw.write(code, ac.lengths[sym]);
    writeAmplitude(bw, val, size);
    run = 0;
  }
  if (run > 0) bw.write(ac.codes[0], ac.lengths[0]);
}

interface EntropySegment {
  index: number;
  /** First entropy byte of the MCU (inclusive). */
  start: number;
  /** End of the MCU entropy bytes (exclusive), i.e. start of its RST marker. */
  end: number;
  /** Absolute offset of the following RST marker, or -1 for the final MCU. */
  markerStart: number;
}

/**
 * Splits restart-interval scan data into per-MCU entropy segments. Each
 * segment is the byte run between RST markers (markers themselves excluded).
 */
export function splitRestartSegments(buf: Uint8Array, start: number, end: number): EntropySegment[] {
  const stop = Math.min(end, buf.length);
  const segs: EntropySegment[] = [];
  let segStart = Math.min(start, stop);
  let i = segStart;
  while (i < stop) {
    if (buf[i] === 0xff && i + 1 < stop) {
      const next = buf[i + 1];
      if (next === 0x00) {
        i += 2;
        continue;
      }
      if (next >= 0xd0 && next <= 0xd7) {
        segs.push({ index: segs.length, start: segStart, end: i, markerStart: i });
        i += 2;
        segStart = i;
        continue;
      }
    }
    i++;
  }
  segs.push({ index: segs.length, start: segStart, end: stop, markerStart: -1 });
  return segs;
}

/**
 * Replaces the entropy bytes of one MCU in a restart-interval stream, keeping
 * every marker and every other segment byte-identical. Replacement bytes must
 * not be 0xFF (the helper folds 0xFF to 0xFE so no accidental marker is made).
 */
export function spliceMcuSegment(base: Uint8Array, mcuIndex: number, bytes: Uint8Array): Uint8Array {
  const st = parseJpeg(base);
  const scan = st.scans[0];
  if (!scan) throw new Error('No JPEG scan');
  const segs = splitRestartSegments(base, scan.start, scan.end);
  const target = segs[mcuIndex];
  if (!target) return base;
  const before = base.subarray(0, target.start);
  const after = base.subarray(target.markerStart >= 0 ? target.markerStart : target.end);
  const out = new Uint8Array(before.length + bytes.length + after.length);
  out.set(before, 0);
  let o = before.length;
  for (let i = 0; i < bytes.length; i++) out[o++] = bytes[i] === 0xff ? 0xfe : bytes[i];
  out.set(after, o);
  return out;
}

/**
 * Encodes RGBA pixels as a baseline sequential JPEG (4:2:0, quality 1..100).
 * `restartInterval` > 0 inserts DRI + RSTn markers after that many MCUs,
 * which limits how far entropy corruption can propagate when decoded.
 */
export function encodeJpeg(img: Img, quality = 82, restartInterval = 0): Uint8Array {
  const w = Math.max(1, img.width | 0);
  const h = Math.max(1, img.height | 0);
  const mcuCols = Math.ceil(w / 16);
  const mcuRows = Math.ceil(h / 16);
  const pw = mcuCols * 16;
  const ph = mcuRows * 16;
  const cw = pw >> 1;
  const ch = ph >> 1;

  // Padded Y, Cb, Cr planes. Chroma is box-averaged 2×2.
  const yPlane = new Float32Array(pw * ph);
  const cbPlane = new Float32Array(cw * ch);
  const crPlane = new Float32Array(cw * ch);
  const src = img.data;
  for (let y = 0; y < ph; y++) {
    const sy = Math.min(h - 1, y);
    for (let x = 0; x < pw; x++) {
      const sx = Math.min(w - 1, x);
      const i = (sy * w + sx) * 4;
      const r = src[i];
      const g = src[i + 1];
      const b = src[i + 2];
      yPlane[y * pw + x] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  for (let cy = 0; cy < ch; cy++) {
    const y0 = Math.min(ph - 1, cy * 2);
    const y1 = Math.min(ph - 1, cy * 2 + 1);
    for (let cx = 0; cx < cw; cx++) {
      const x0 = Math.min(pw - 1, cx * 2);
      const x1 = Math.min(pw - 1, cx * 2 + 1);
      let cb = 0;
      let cr = 0;
      for (let dy = 0; dy < 2; dy++) {
        const row = (dy === 0 ? y0 : y1) * pw;
        for (let dx = 0; dx < 2; dx++) {
          const px = dx === 0 ? x0 : x1;
          const yy = yPlane[row + px];
          // Recover chroma from RGB: compute from original pixel values directly.
          const ox = Math.min(w - 1, px);
          const oy = Math.min(h - 1, dy === 0 ? y0 : y1);
          const off = (oy * w + ox) * 4;
          const r = src[off];
          const g = src[off + 1];
          const b = src[off + 2];
          cb += 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          cr += 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          void yy;
        }
      }
      cbPlane[cy * cw + cx] = cb * 0.25;
      crPlane[cy * cw + cx] = cr * 0.25;
    }
  }

  const qLuma = scaleQuant(JPEG_LUMA_QUANT, quality);
  const qChroma = scaleQuant(JPEG_CHROMA_QUANT, quality);
  const qLumaZig = new Uint8Array(64);
  const qChromaZig = new Uint8Array(64);
  for (let k = 0; k < 64; k++) {
    qLumaZig[k] = qLuma[ZIGZAG[k]];
    qChromaZig[k] = qChroma[ZIGZAG[k]];
  }

  const out = new ByteWriter(Math.max(4096, w * h));
  // SOI
  out.u16(0xffd8);
  // APP0 JFIF
  out.u16(0xffe0);
  out.u16(16);
  out.bytes([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  // DQT (two 8-bit tables, zigzag order)
  out.u16(0xffdb);
  out.u16(132);
  out.u8(0x00);
  out.bytes(qLumaZig);
  out.u8(0x01);
  out.bytes(qChromaZig);
  // SOF0
  out.u16(0xffc0);
  out.u16(17);
  out.u8(8);
  out.u16(h);
  out.u16(w);
  out.u8(3);
  out.bytes([1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  // DHT: four standard tables
  const writeDht = (classId: number, id: number, spec: HuffmanSpec) => {
    out.u16(0xffc4);
    out.u16(2 + 1 + 16 + spec.vals.length);
    out.u8((classId << 4) | id);
    out.bytes(spec.bits);
    out.bytes(spec.vals);
  };
  writeDht(0, 0, STD_HUFFMAN.dcL);
  writeDht(1, 0, STD_HUFFMAN.acL);
  writeDht(0, 1, STD_HUFFMAN.dcC);
  writeDht(1, 1, STD_HUFFMAN.acC);
  const dri = Math.max(0, Math.floor(Number.isFinite(restartInterval) ? restartInterval : 0));
  if (dri > 0) {
    // DRI: define restart interval (in MCUs).
    out.u16(0xffdd);
    out.u16(4);
    out.u16(dri);
  }
  // SOS
  out.u16(0xffda);
  out.u16(12);
  out.u8(3);
  out.bytes([1, 0x00, 2, 0x11, 3, 0x11]);
  out.bytes([0, 63, 0]);

  const bw = new BitWriter(out);
  const coefZig = new Int32Array(64);
  const yState: EncState = { pred: 0 };
  const cbState: EncState = { pred: 0 };
  const crState: EncState = { pred: 0 };

  let mcuCount = 0;
  let rstIndex = 0;
  for (let my = 0; my < mcuRows; my++) {
    for (let mx = 0; mx < mcuCols; mx++) {
      // Y: 2×2 blocks of 8×8
      encodeBlock(bw, yPlane, pw, mx * 16, my * 16, qLumaZig, ENC.dcL, ENC.acL, yState, coefZig);
      encodeBlock(bw, yPlane, pw, mx * 16 + 8, my * 16, qLumaZig, ENC.dcL, ENC.acL, yState, coefZig);
      encodeBlock(bw, yPlane, pw, mx * 16, my * 16 + 8, qLumaZig, ENC.dcL, ENC.acL, yState, coefZig);
      encodeBlock(bw, yPlane, pw, mx * 16 + 8, my * 16 + 8, qLumaZig, ENC.dcL, ENC.acL, yState, coefZig);
      // Cb, Cr: 1 block each at half resolution
      encodeBlock(bw, cbPlane, cw, mx * 8, my * 8, qChromaZig, ENC.dcC, ENC.acC, cbState, coefZig);
      encodeBlock(bw, crPlane, cw, mx * 8, my * 8, qChromaZig, ENC.dcC, ENC.acC, crState, coefZig);
      mcuCount++;
      const isLast = my === mcuRows - 1 && mx === mcuCols - 1;
      if (dri > 0 && mcuCount % dri === 0 && !isLast) {
        // Byte-align, emit RSTn and reset DC predictors.
        bw.flush();
        out.u16(0xffd0 | (rstIndex & 7));
        rstIndex++;
        yState.pred = 0;
        cbState.pred = 0;
        crState.pred = 0;
      }
    }
  }
  bw.flush();
  out.u16(0xffd9); // EOI
  return out.finish();
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

interface JpegComponentInfo {
  id: number;
  h: number;
  v: number;
  tq: number;
}

interface JpegQuantEntry {
  id: number;
  precision: number;
  /** Byte offset of the first table value in the stream. */
  offset: number;
  /** Quantisation values in zigzag order (8-bit precision). */
  values: Uint8Array;
}

interface JpegScanInfo {
  start: number;
  end: number;
  components: { id: number; dcTable: number; acTable: number }[];
}

interface JpegStructure {
  width: number;
  height: number;
  progressive: boolean;
  sofMarker: number;
  components: JpegComponentInfo[];
  quantTables: JpegQuantEntry[];
  scans: JpegScanInfo[];
  restartInterval: number;
  /** True when the stream contains a baseline SOF + SOS pair. */
  baseline: boolean;
}

export function parseJpeg(buf: Uint8Array): JpegStructure {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new Error('Invalid JPEG header');
  }
  let pos = 2;
  let width = 0;
  let height = 0;
  let sofMarker = 0;
  let progressive = false;
  let components: JpegComponentInfo[] = [];
  const quantTables: JpegQuantEntry[] = [];
  const scans: JpegScanInfo[] = [];
  let restartInterval = 0;

  while (pos + 1 < buf.length) {
    if (buf[pos] !== 0xff) {
      pos++;
      continue;
    }
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos++];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break;
    if (pos + 1 >= buf.length) break;
    const len = (buf[pos] << 8) | buf[pos + 1];
    if (len < 2 || pos + len > buf.length) break;
    const data = pos + 2;
    const segEnd = pos + len;

    if (marker === 0xdb) {
      let p = data;
      while (p < segEnd) {
        const pqTq = buf[p++];
        const precision = pqTq >> 4;
        const id = pqTq & 0x0f;
        const count = precision === 0 ? 64 : 128;
        if (p + count > segEnd) break;
        const values = new Uint8Array(64);
        if (precision === 0) {
          for (let i = 0; i < 64; i++) values[i] = buf[p + i];
        } else {
          for (let i = 0; i < 64; i++) values[i] = Math.max(1, Math.min(255, (buf[p + i * 2] << 8) | buf[p + i * 2 + 1]));
        }
        quantTables.push({ id, precision, offset: p, values });
        p += count;
      }
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      sofMarker = marker;
      progressive = marker === 0xc2;
      if (data + 6 > segEnd) throw new Error('Truncated SOF segment');
      height = (buf[data + 1] << 8) | buf[data + 2];
      width = (buf[data + 3] << 8) | buf[data + 4];
      const n = buf[data + 5];
      components = [];
      for (let i = 0; i < n; i++) {
        const o = data + 6 + i * 3;
        if (o + 2 >= segEnd) break;
        components.push({ id: buf[o], h: Math.max(1, buf[o + 1] >> 4), v: Math.max(1, buf[o + 1] & 15), tq: buf[o + 2] });
      }
    } else if (marker === 0xdd) {
      if (data + 2 <= segEnd) restartInterval = (buf[data] << 8) | buf[data + 1];
    } else if (marker === 0xda) {
      const ns = buf[data];
      const comps: { id: number; dcTable: number; acTable: number }[] = [];
      for (let i = 0; i < ns; i++) {
        const o = data + 1 + i * 2;
        if (o + 1 >= segEnd) break;
        comps.push({ id: buf[o], dcTable: buf[o + 1] >> 4, acTable: buf[o + 1] & 15 });
      }
      const start = segEnd;
      let end = buf.length;
      let q = start;
      while (q < buf.length - 1) {
        if (buf[q] === 0xff) {
          const next = buf[q + 1];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            q += 2;
            continue;
          }
          if (next === 0xff) {
            q++;
            continue;
          }
          end = q;
          break;
        }
        q++;
      }
      scans.push({ start, end, components: comps });
      pos = end;
      if (progressive) continue;
      break;
    }
    pos = segEnd;
  }

  if (!width || !height || !components.length) throw new Error('Invalid JPEG frame header');
  if (!scans.length) throw new Error('Could not locate JPEG scan data');
  return {
    width,
    height,
    progressive,
    sofMarker,
    components,
    quantTables,
    scans,
    restartInterval,
    baseline: sofMarker === 0xc0 || sofMarker === 0xc1,
  };
}

// ---------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------

class BitReader {
  buf: Uint8Array;
  pos: number;
  end: number;
  acc = 0;
  bits = 0;
  eof = false;
  tolerant: boolean;
  constructor(buf: Uint8Array, start: number, end: number, tolerant: boolean) {
    this.buf = buf;
    this.pos = start;
    this.end = Math.min(end, buf.length);
    this.tolerant = tolerant;
  }
  private nextByte(): number {
    if (this.pos >= this.end) {
      this.eof = true;
      return -1;
    }
    const b = this.buf[this.pos++];
    if (b !== 0xff) return b;
    // 0xFF: inspect the following byte.
    let p = this.pos;
    while (p < this.end && this.buf[p] === 0xff) p++;
    if (p >= this.end) {
      this.pos = p;
      this.eof = true;
      return -1;
    }
    const next = this.buf[p];
    if (next === 0x00) {
      this.pos = p + 1;
      return 0xff;
    }
    // Marker (RSTn, EOI, etc.): do not consume it here; signal end of data.
    this.pos = p - 1; // point back at first 0xff
    this.eof = true;
    return -1;
  }
  readBit(): number {
    if (this.bits === 0) {
      const b = this.nextByte();
      if (b < 0) return this.tolerant ? 0 : -1;
      this.acc = b;
      this.bits = 8;
    }
    this.bits--;
    return (this.acc >> this.bits) & 1;
  }
  align(): void {
    this.bits = 0;
    this.acc = 0;
  }
  /** Skips a restart marker at the current byte position. Returns true when one was found. */
  skipRestart(): boolean {
    this.align();
    const p = this.pos;
    if (p + 1 < this.end && this.buf[p] === 0xff && this.buf[p + 1] >= 0xd0 && this.buf[p + 1] <= 0xd7) {
      this.pos = p + 2;
      this.eof = false;
      return true;
    }
    // Tolerate fill bytes before the marker.
    let q = p;
    while (q + 1 < this.end && this.buf[q] === 0xff) q++;
    if (q + 1 < this.end && this.buf[q] === 0xff && this.buf[q + 1] >= 0xd0 && this.buf[q + 1] <= 0xd7) {
      this.pos = q + 2;
      this.eof = false;
      return true;
    }
    if (this.tolerant) {
      // Corrupted bits can make a block overrun into the next restart segment.
      // Resynchronise on the next RST marker so damage stays inside one MCU.
      for (let r = p; r + 1 < this.end; r++) {
        if (this.buf[r] === 0xff) {
          let n = r + 1;
          while (n < this.end && this.buf[n] === 0xff) n++;
          if (n < this.end && this.buf[n] >= 0xd0 && this.buf[n] <= 0xd7) {
            this.pos = n + 1;
            this.eof = false;
            return true;
          }
        }
      }
      this.pos = this.end;
      this.eof = true;
    }
    return false;
  }
}

function decodeSymbol(table: HuffDecodeTable, reader: BitReader): number {
  let code = 0;
  for (let len = 1; len <= 16; len++) {
    const bit = reader.readBit();
    if (bit < 0) return -1;
    code = (code << 1) | bit;
    const maxCode = table.maxCode[len];
    if (maxCode >= 0 && code <= maxCode) {
      const idx = table.valPtr[len] + code - table.minCode[len];
      return idx < table.vals.length ? table.vals[idx] : -1;
    }
  }
  return -1;
}

function receiveExtend(reader: BitReader, size: number): number {
  if (size === 0) return 0;
  if (size > 14) {
    for (let i = 0; i < size; i++) reader.readBit();
    return 0;
  }
  let v = 0;
  for (let i = 0; i < size; i++) {
    const bit = reader.readBit();
    v = (v << 1) | (bit < 0 ? 0 : bit);
  }
  if (v < 1 << (size - 1)) v -= (1 << size) - 1;
  return v;
}

const COEF_NAT = new Float64Array(64);
const IDCT_TMP = new Float64Array(64);

function idctToPlane(plane: Uint8ClampedArray, planeW: number, ox: number, oy: number): void {
  // rows: TMP[y, v] = sum_u C[u, y] * coef[u, v]
  for (let y = 0; y < 8; y++) {
    for (let v = 0; v < 8; v++) {
      let s = 0;
      for (let u = 0; u < 8; u++) s += COS[u * 8 + y] * COEF_NAT[u * 8 + v];
      IDCT_TMP[y * 8 + v] = s;
    }
  }
  for (let y = 0; y < 8; y++) {
    const row = (oy + y) * planeW + ox;
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let v = 0; v < 8; v++) s += IDCT_TMP[y * 8 + v] * COS[v * 8 + x];
      const val = Math.round(s + 128);
      plane[row + x] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
  }
}

interface DecComponent {
  info: JpegComponentInfo;
  plane: Uint8ClampedArray;
  planeW: number;
  planeH: number;
  blocksW: number;
  blocksH: number;
  dc: HuffDecodeTable;
  ac: HuffDecodeTable;
  quant: Uint8Array;
  pred: number;
}

interface DecodeOptions {
  /** When true, damaged streams decode with resync instead of throwing. */
  tolerant?: boolean;
}

interface DecodedJpeg {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  structure: JpegStructure;
  /** Number of invalid Huffman/stream events met while decoding (tolerant mode). */
  errors: number;
}

/** Decodes a baseline JPEG stream into RGBA pixels. Throws on unsupported/invalid streams. */
export function decodeJpeg(buf: Uint8Array, opts: DecodeOptions = {}): DecodedJpeg {
  const tolerant = opts.tolerant === true;
  const st = parseJpeg(buf);
  if (!st.baseline) throw new Error(st.progressive ? 'Progressive JPEG is not supported' : 'Unsupported JPEG frame');
  if (!st.scans.length) throw new Error('Missing JPEG scan');
  const scan = st.scans[0];
  if (scan.components.length !== st.components.length) throw new Error('Scan/component mismatch');
  const width = st.width;
  const height = st.height;
  const maxH = Math.max(...st.components.map((c) => c.h));
  const maxV = Math.max(...st.components.map((c) => c.v));
  const mcuCols = Math.ceil(width / (8 * maxH));
  const mcuRows = Math.ceil(height / (8 * maxV));

  // Huffman tables from DHT segments.
  const huffTables = new Map<string, HuffDecodeTable>();
  parseDht(buf, huffTables);

  // Quant tables by id.
  const quantById = new Map<number, Uint8Array>();
  for (const q of st.quantTables) quantById.set(q.id, q.values);

  const comps: DecComponent[] = st.components.map((info) => {
    const blocksW = mcuCols * info.h;
    const blocksH = mcuRows * info.v;
    const planeW = blocksW * 8;
    const planeH = blocksH * 8;
    const plane = new Uint8ClampedArray(planeW * planeH);
    plane.fill(128);
    const sc = scan.components.find((c) => c.id === info.id);
    const dc = huffTables.get(`0:${sc?.dcTable ?? 0}`);
    const ac = huffTables.get(`1:${sc?.acTable ?? 0}`);
    if (!dc || !ac) throw new Error('Missing Huffman table for component');
    const quant = quantById.get(info.tq);
    if (!quant) throw new Error('Missing quantisation table for component');
    return { info, plane, planeW, planeH, blocksW, blocksH, dc, ac, quant, pred: 0 };
  });

  const reader = new BitReader(buf, scan.start, scan.end, tolerant);
  let errors = 0;
  let mcuIndex = 0;
  const coefZig = new Int32Array(64);

  const decodeOneBlock = (comp: DecComponent, bx: number, by: number): void => {
    coefZig.fill(0);
    const dcSym = decodeSymbol(comp.dc, reader);
    let diff = 0;
    if (dcSym >= 0 && dcSym <= 11) {
      diff = receiveExtend(reader, dcSym);
    } else if (dcSym > 11) {
      errors++;
    } else {
      errors++;
    }
    comp.pred = Math.max(-2048, Math.min(2047, comp.pred + diff));
    COEF_NAT.fill(0);
    COEF_NAT[0] = comp.pred * comp.quant[0];
    let k = 1;
    while (k < 64) {
      const rs = decodeSymbol(comp.ac, reader);
      if (rs < 0) {
        errors++;
        break;
      }
      if (rs === 0) break;
      if (rs === 0xf0) {
        k += 16;
        continue;
      }
      const run = rs >> 4;
      const size = rs & 15;
      if (size === 0) {
        errors++;
        break;
      }
      if (size > 12) {
        errors++;
        for (let i = 0; i < size; i++) reader.readBit();
        break;
      }
      k += run;
      if (k >= 64) break;
      const val = receiveExtend(reader, size);
      COEF_NAT[ZIGZAG[k]] = val * comp.quant[k];
      k++;
    }
    idctToPlane(comp.plane, comp.planeW, bx * 8, by * 8);
  };

  for (let my = 0; my < mcuRows; my++) {
    for (let mx = 0; mx < mcuCols; mx++) {
      if (st.restartInterval > 0 && mcuIndex > 0 && mcuIndex % st.restartInterval === 0) {
        reader.skipRestart();
        for (const c of comps) c.pred = 0;
      }
      for (const comp of comps) {
        for (let vy = 0; vy < comp.info.v; vy++) {
          for (let hx = 0; hx < comp.info.h; hx++) {
            decodeOneBlock(comp, mx * comp.info.h + hx, my * comp.info.v + vy);
          }
        }
      }
      mcuIndex++;
      if (reader.eof && !tolerant) {
        // Some encoders pad the final MCU; tolerate only if we are at the very end.
        if (my !== mcuRows - 1 || mx !== mcuCols - 1) throw new Error('Truncated JPEG scan');
      }
    }
  }

  // Colour conversion. Component 0 = Y, others = Cb, Cr (single-component = grayscale).
  const out = createImg(width, height);
  const d = out.data;
  if (comps.length === 1) {
    const yp = comps[0].plane;
    const yw = comps[0].planeW;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = yp[y * yw + x];
        const i = (y * width + x) * 4;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
  } else {
    const [yc, cbc, crc] = comps;
    for (let y = 0; y < height; y++) {
      const yRow = Math.min(yc.planeH - 1, Math.floor((y * yc.info.v) / maxV));
      const cbRow = Math.min(cbc.planeH - 1, Math.floor((y * cbc.info.v) / maxV));
      const crRow = Math.min(crc.planeH - 1, Math.floor((y * crc.info.v) / maxV));
      for (let x = 0; x < width; x++) {
        const yx = Math.min(yc.planeW - 1, Math.floor((x * yc.info.h) / maxH));
        const cbx = Math.min(cbc.planeW - 1, Math.floor((x * cbc.info.h) / maxH));
        const crx = Math.min(crc.planeW - 1, Math.floor((x * crc.info.h) / maxH));
        const Y = yc.plane[yRow * yc.planeW + yx];
        const Cb = cbc.plane[cbRow * cbc.planeW + cbx] - 128;
        const Cr = crc.plane[crRow * crc.planeW + crx] - 128;
        const i = (y * width + x) * 4;
        d[i] = Y + 1.402 * Cr;
        d[i + 1] = Y - 0.344136 * Cb - 0.714136 * Cr;
        d[i + 2] = Y + 1.772 * Cb;
        d[i + 3] = 255;
      }
    }
  }
  return { width, height, data: d, structure: st, errors };
}

function parseDht(buf: Uint8Array, tables: Map<string, HuffDecodeTable>): void {
  // Walk markers from SOI to SOS, collecting DHT segments only (cheap, robust).
  let pos = 2;
  while (pos + 3 < buf.length) {
    if (buf[pos] !== 0xff) {
      pos++;
      continue;
    }
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos++];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 1 >= buf.length) break;
    const len = (buf[pos] << 8) | buf[pos + 1];
    if (len < 2 || pos + len > buf.length) break;
    if (marker === 0xda) break;
    if (marker === 0xc4) {
      let p = pos + 2;
      const end = pos + len;
      while (p < end) {
        const tcTh = buf[p++];
        const classId = tcTh >> 4;
        const id = tcTh & 15;
        if (p + 16 > end) break;
        const counts = buf.subarray(p, p + 16);
        p += 16;
        let total = 0;
        for (let i = 0; i < 16; i++) total += counts[i];
        if (p + total > end) break;
        const vals = buf.subarray(p, p + total);
        p += total;
        tables.set(`${classId}:${id}`, buildDecodeTable(counts, vals));
      }
    }
    pos += len;
  }
}

/** Mutates quantisation table bytes (8-bit tables only), DQT-melt style. */
export function mutateDqtTables(base: Uint8Array, tables: readonly JpegQuantEntry[], rng: Rng, strength = 6): Uint8Array {
  const out = new Uint8Array(base);
  const s = Math.max(1, Math.min(20, strength));
  for (const table of tables) {
    if (table.precision !== 0) continue;
    // DC quantiser drives global contrast/colour cast.
    if (rng.next() < 0.85) {
      const factor = rng.range(0.4, 2.8);
      out[table.offset] = Math.max(2, Math.min(120, Math.round(out[table.offset] * factor)));
    }
    // AC quantisers: mix tiny (ringing / sharp colour) and huge (bold blocks).
    const edits = Math.max(2, Math.min(40, Math.round(s * 1.8)));
    for (let e = 0; e < edits; e++) {
      const k = rng.int(1, 63);
      const pos = table.offset + k;
      if (rng.next() < 0.45) out[pos] = rng.int(1, Math.max(2, Math.min(12, Math.round(3 + s))));
      else out[pos] = rng.int(Math.max(30, 60 - s * 2), 245);
    }
  }
  return out;
}
