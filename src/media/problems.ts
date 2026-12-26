import type { TextKey } from '../i18n';
import { Cancelled } from './ffmpeg';

export interface Problem {
  text: TextKey;
  /** What the tool itself said. */
  detail?: string;
}

/** Why a long operation has ended early, in plain words. */
export function problemOf(err: unknown): Problem {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof Cancelled) return { text: 'Stopped' };
  if (/memory|alloc|too large/i.test(message)) return { text: 'The picture or file is too big for this device. Choose a smaller size.' };
  if (message === 'ffmpeg-load' || message === 'ai-load' || /fetch|import/i.test(message))
    return { text: 'Could not download the tool. Check the internet and try again.' };
  return { text: 'It did not work. Try other settings.', detail: message };
}
