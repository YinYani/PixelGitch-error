import { IN_PLACE, runFfmpeg } from '../media/ffmpeg';
import { layersAt } from './compose';
import type { Sides } from './loudness';
import { mediaOf } from './media';
import { exactFps, type Composition, type Project } from './model';
import { isSteady, type Wanted } from './sources';

/**
 * Sound of layers that change their speed, run backwards, repeat or have an
 * animated loudness. It is put together here sample by sample from the same
 * moments that the pictures are taken from, so both always fit.
 */

export const SOUND_RATE = 48000;

/** Sources are unpacked in pieces of this length, seconds. */
const PIECE = 20;
/** A little more is unpacked on both sides, for a decoder needs a moment to begin. */
export const EDGE = 0.25;
/** Where FFmpeg begins to read. Looking for the very beginning would lose the first moments of AAC. */
export const readFrom = (seconds: number) => (seconds > 0 ? ['-ss', String(+seconds.toFixed(6))] : []);
/** Every sample at its own time, also when the file begins later or has holes. */
export const IN_TIME = `aresample=${SOUND_RATE}:async=1:first_pts=0`;
const KEPT_PIECES = 8;
/** Moments are looked up so many times in a frame; between them the way is straight. */
const LOOKS = 4;

type Piece = Float32Array | null;
const pieces = new Map<string, Promise<Piece>>();

/** Two channels one after the other in turns; null = there is no sound. */
function pieceOf(assetId: string, index: number, signal: AbortSignal): Promise<Piece> {
  const name = `${assetId}:${index}`;
  const kept = pieces.get(name);
  if (kept) {
    pieces.delete(name);
    pieces.set(name, kept);
    return kept;
  }
  const next = unpack(assetId, index, signal);
  pieces.set(name, next);
  next.catch(() => pieces.delete(name));
  for (const old of pieces.keys()) {
    if (pieces.size <= KEPT_PIECES) break;
    pieces.delete(old);
  }
  return next;
}

async function unpack(assetId: string, index: number, signal: AbortSignal): Promise<Piece> {
  const from = Math.max(0, index * PIECE - EDGE);
  const length = (index + 1) * PIECE + EDGE - from;
  const file = `${IN_PLACE}/source`;
  const samples = Math.round(length * SOUND_RATE);
  const [out] = await runFfmpeg(
    {
      inputs: [],
      inPlace: [{ name: 'source', data: mediaOf(assetId)!.blob }],
      output: 'piece.pcm',
      args: async (soundOf) => {
        const about = await soundOf(file);
        // A silent piece stands for a file without sound and for the time after its end.
        const silence = ['-f', 'lavfi', '-i', `anullsrc=r=${SOUND_RATE}:cl=stereo`];
        const mono = about && /, mono\b/.test(about) ? 'pan=stereo|c0=c0|c1=c0,' : '';
        const sound = `[0:a:0]${mono}${IN_TIME},aformat=sample_fmts=fltp:channel_layouts=stereo[a]`;
        return [
          ...(about ? [...readFrom(from), '-t', String(length), '-i', file] : []),
          ...silence,
          ...['-filter_complex', about ? `${sound};[a][1:a]amix=inputs=2:normalize=0:duration=longest[out]` : '[0:a]anull[out]'],
          ...['-map', '[out]', '-t', String(length), '-f', 'f32le', '-ar', String(SOUND_RATE), 'piece.pcm'],
        ];
      },
    },
    signal,
  );
  const all = new Float32Array(out.data.buffer, out.data.byteOffset, Math.min(samples * 2, out.data.byteLength >> 2));
  // Pieces begin exactly at their place; what was unpacked before it stays only as an edge for reading between samples.
  return all;
}

/** A stretch of one source under a stretch of the result. */
interface Run {
  assetId: string;
  /** Samples of the result. */
  from: number;
  to: number;
  /** Seconds of the source at both ends, and the loudness there. */
  time: [number, number];
  level: [Sides, Sides];
}

const loud = ({ level, sides }: Wanted): Sides => [level * sides[0], level * sides[1]];

/** What sounds between two moments of a composition, seconds. */
function findRuns(p: Project, comp: Composition, from: number, to: number, take: (w: Wanted) => boolean): Run[] {
  const fps = exactFps(comp.fps);
  const first = Math.floor(from * fps * LOOKS + 1e-6);
  const last = Math.ceil(to * fps * LOOKS - 1e-6);
  const sample = (look: number) => Math.round((Math.min(to, Math.max(from, look / LOOKS / fps)) - from) * SOUND_RATE);
  const runs: Run[] = [];
  const heardAt = (frame: number) => layersAt(p, comp, frame, { exact: true }).filter((w) => w.heard && w.layer.assetId && take(w));
  for (let look = first; look < last; look++) {
    const [begin, end] = [sample(look), sample(look + 1)];
    if (end <= begin) continue;
    const start = begin / SOUND_RATE + from;
    const seconds = (end - begin) / SOUND_RATE;
    const now = heardAt(start * fps + 1e-7);
    if (!now.length) continue;
    const later = new Map(heardAt((start + seconds) * fps - 1e-7).map((w) => [w.path, w]));
    for (const w of now) {
      const next = later.get(w.path);
      const straight = w.time + w.rate * seconds;
      // Without the same layer at the other end, as when it is over or begins again, it goes on as it began.
      const same = next && next.lap === w.lap;
      const time = same ? next.time : straight;
      if (!isSteady(Math.abs(time - w.time) / seconds) || (!w.level && !next?.level)) continue;
      runs.push({ assetId: w.layer.assetId!, from: begin, to: end, time: [w.time, time], level: [loud(w), loud(same ? next : w)] });
    }
  }
  return runs;
}

/**
 * Sound of the layers chosen by `take` between two moments of a composition,
 * seconds: left and right in turns; null = nothing is heard.
 */
export async function mixSound(
  p: Project,
  comp: Composition,
  from: number,
  to: number,
  take: (w: Wanted) => boolean,
  signal: AbortSignal,
): Promise<Float32Array<ArrayBuffer> | null> {
  const runs = findRuns(p, comp, from, to, take);
  if (!runs.length) return null;
  const out = new Float32Array(Math.round((to - from) * SOUND_RATE) * 2);
  for (const run of runs) await addRun(out, run, signal);
  return out;
}

async function addRun(out: Float32Array, { assetId, from, to, time, level }: Run, signal: AbortSignal): Promise<void> {
  const count = to - from;
  const step = ((time[1] - time[0]) * SOUND_RATE) / count;
  // Faster than the source several of its samples make one, or high tones would turn into noise.
  const several = Math.max(1, Math.round(Math.abs(step)));
  let piece: Piece = null;
  let index = -1;
  let zero = 0;
  for (let i = 0; i < count; i++) {
    const seconds = time[0] + (i * step) / SOUND_RATE;
    if (seconds < 0) continue;
    const wanted = Math.floor(seconds / PIECE);
    if (wanted !== index) {
      index = wanted;
      piece = await pieceOf(assetId, index, signal);
      zero = Math.round(Math.max(0, index * PIECE - EDGE) * SOUND_RATE);
    }
    if (!piece) continue;
    const at = seconds * SOUND_RATE - zero;
    let [left, right] = [0, 0];
    for (let k = 0; k < several; k++) {
      const place = Math.max(0, at + (k * step) / several);
      const whole = Math.floor(place + 1e-6);
      const part = Math.max(0, place - whole);
      const j = whole * 2;
      if (j + 3 >= piece.length) continue;
      left += piece[j] + (piece[j + 2] - piece[j]) * part;
      right += piece[j + 1] + (piece[j + 3] - piece[j + 1]) * part;
    }
    const way = i / count;
    out[(from + i) * 2] += (left * (level[0][0] + (level[1][0] - level[0][0]) * way)) / several;
    out[(from + i) * 2 + 1] += (right * (level[0][1] + (level[1][1] - level[0][1]) * way)) / several;
  }
}
