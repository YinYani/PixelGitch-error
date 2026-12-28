import { IN_PLACE, runFfmpeg } from '../media/ffmpeg';
import { mediaOf } from './media';

/** Peaks of a sound for its picture on the timeline. They are made once for a file, when it is first seen. */

/** Peaks for a second of the source. */
export const PEAKS = 100;
/** Numbers for a second of an unpacked sound: enough for a picture and for finding beats, and it takes little memory. */
export const SOUND_POINTS = 8000;
/** The browser unpacks a whole file at once; bigger ones go piece by piece through FFmpeg. */
const AT_ONCE = { seconds: 15 * 60, bytes: 150 * 1024 * 1024 };
/** Between the pieces other work gets its turn, seconds. */
const PIECE = 120;

export interface Wave {
  /** 0..255 */
  peaks: Uint8Array;
  /** How many of them are there already. */
  done: number;
}

const waves = new Map<string, Wave>();
const listeners = new Set<() => void>();
let changes = 0;
export const onWave = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** Another number after every change. */
export const waveChanges = () => changes;
const tell = () => {
  changes++;
  for (const listener of listeners) listener();
};

export function waveOf(assetId: string, seconds: number): Wave {
  let wave = waves.get(assetId);
  if (!wave) {
    waves.set(assetId, (wave = { peaks: new Uint8Array(Math.ceil(seconds * PEAKS) + 1), done: 0 }));
    // Without its picture a sound works as well.
    void make(assetId, seconds, wave).catch(() => {});
  }
  return wave;
}

/** Puts the loudest of every hundredth of a second into the wave. */
function fill(wave: Wave, { from, channels, full }: SoundPiece): void {
  const first = from * PEAKS;
  const step = SOUND_POINTS / PEAKS;
  const count = Math.min(wave.peaks.length - first, Math.ceil(channels[0].length / step));
  for (let i = 0; i < count; i++) {
    let most = 0;
    const end = Math.min(channels[0].length, Math.round((i + 1) * step));
    for (const c of channels) for (let j = Math.round(i * step); j < end; j++) most = Math.max(most, Math.abs(c[j]));
    wave.peaks[first + i] = Math.min(255, Math.round((most / full) * 255));
  }
  wave.done = Math.max(wave.done, first + count);
  tell();
}

export interface SoundPiece {
  /** Where it begins, seconds. */
  from: number;
  channels: readonly ArrayLike<number>[];
  /** The loudest number there can be. */
  full: number;
}

/** Unpacks a sound that lasts `seconds`, at least as far as `until`; `take` gets it whole or piece after piece. */
export async function readSound(blob: Blob, seconds: number, until: number, signal: AbortSignal, take: (piece: SoundPiece) => void): Promise<void> {
  if (seconds <= AT_ONCE.seconds && blob.size <= AT_ONCE.bytes) {
    try {
      const context = new OfflineAudioContext(1, 1, SOUND_POINTS);
      const sound = await context.decodeAudioData(await blob.arrayBuffer());
      return take({ from: 0, channels: Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i)), full: 1 });
    } catch {
      // FFmpeg knows more formats.
    }
  }
  for (let from = 0; from < until; from += PIECE) {
    const [out] = await runFfmpeg(
      {
        inputs: [],
        inPlace: [{ name: 'source', data: blob }],
        args: [
          ...['-ss', String(from), '-t', String(PIECE), '-i', `${IN_PLACE}/source`],
          ...['-map', '0:a:0', '-ac', '1', '-ar', String(SOUND_POINTS), '-f', 's16le', 'wave.pcm'],
        ],
        output: 'wave.pcm',
      },
      signal,
    );
    take({ from, channels: [new Int16Array(out.data.buffer, out.data.byteOffset, out.data.byteLength >> 1)], full: 32768 });
  }
}

const make = async (assetId: string, seconds: number, wave: Wave) =>
  readSound(mediaOf(assetId)!.blob, seconds, seconds, new AbortController().signal, (piece) => fill(wave, piece));
