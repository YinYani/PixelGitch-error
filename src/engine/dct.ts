/**
 * 8×8 DCT-II / IDCT math used by the DCT Blocks effect. It mirrors the DQT
 * quantization idea from the JPEG pipeline in the pixel domain.
 * Orthonormal transform, standard JPEG luminance/chrominance quantisation tables.
 */

const DCT_N = 8;

/** Orthonormal DCT-II cosine basis C[u * 8 + x]. */
const DCT_COS = (() => {
  const c = new Float32Array(DCT_N * DCT_N);
  for (let u = 0; u < DCT_N; u++) {
    const alpha = u === 0 ? Math.sqrt(1 / DCT_N) : Math.sqrt(2 / DCT_N);
    for (let x = 0; x < DCT_N; x++) {
      c[u * DCT_N + x] = alpha * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * DCT_N));
    }
  }
  return c;
})();

export const JPEG_LUMA_QUANT: readonly number[] = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22,
  37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

export const JPEG_CHROMA_QUANT: readonly number[] = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

/** Standard JPEG quality → quantisation scale (1..100). */
function qualityScale(quality: number): number {
  const q = Math.max(1, Math.min(100, Number.isFinite(quality) ? quality : 50));
  return q < 50 ? 5000 / q : 200 - 2 * q;
}

/** Builds an 8×8 quantisation table for a quality value (1..255, clamped). */
export function buildQuantTable(base: readonly number[], quality: number): Float32Array {
  const scale = qualityScale(quality);
  const out = new Float32Array(DCT_N * DCT_N);
  for (let i = 0; i < out.length; i++) {
    const v = Math.floor((base[i] * scale + 50) / 100);
    out[i] = Math.max(1, Math.min(255, v));
  }
  return out;
}

// Shared scratch buffers (functions are synchronous and single-threaded).
const TMP = new Float32Array(DCT_N * DCT_N);
const COS = DCT_COS;

/** Forward 2D DCT-II, 8×8, row-major. `out` may not alias `input`. */
export function dct8x8(input: Float32Array, out: Float32Array): void {
  // temp[u, x] = sum_y C[u, y] * input[y, x]
  for (let u = 0; u < DCT_N; u++) {
    for (let x = 0; x < DCT_N; x++) {
      let s = 0;
      for (let y = 0; y < DCT_N; y++) s += COS[u * DCT_N + y] * input[y * DCT_N + x];
      TMP[u * DCT_N + x] = s;
    }
  }
  // out[u, v] = sum_x temp[u, x] * C[v, x]
  for (let u = 0; u < DCT_N; u++) {
    for (let v = 0; v < DCT_N; v++) {
      let s = 0;
      for (let x = 0; x < DCT_N; x++) s += TMP[u * DCT_N + x] * COS[v * DCT_N + x];
      out[u * DCT_N + v] = s;
    }
  }
}

/** Inverse 2D DCT, 8×8, row-major. `out` may not alias `input`. */
export function idct8x8(input: Float32Array, out: Float32Array): void {
  // temp[y, v] = sum_u C[u, y] * input[u, v]
  for (let y = 0; y < DCT_N; y++) {
    for (let v = 0; v < DCT_N; v++) {
      let s = 0;
      for (let u = 0; u < DCT_N; u++) s += COS[u * DCT_N + y] * input[u * DCT_N + v];
      TMP[y * DCT_N + v] = s;
    }
  }
  // out[y, x] = sum_v temp[y, v] * C[v, x]
  for (let y = 0; y < DCT_N; y++) {
    for (let x = 0; x < DCT_N; x++) {
      let s = 0;
      for (let v = 0; v < DCT_N; v++) s += TMP[y * DCT_N + v] * COS[v * DCT_N + x];
      out[y * DCT_N + x] = s;
    }
  }
}
