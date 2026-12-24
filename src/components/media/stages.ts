import type { TextKey } from '../../i18n';
import type { Stage } from '../../media/ffmpeg';

export const STAGE_LABELS: Record<Stage, TextKey> = {
  download: 'Downloading FFmpeg, 35 MB, only once…',
  start: 'Starting FFmpeg…',
  work: 'Working…',
};
