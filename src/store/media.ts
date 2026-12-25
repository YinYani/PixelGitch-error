import { create } from 'zustand';
import { defaultConvert, type Converted, type ConvertSettings } from '../media/convert';
import { defaultEnhance, type EnhanceSettings } from '../media/enhance';
import type { OutputFile } from '../media/ffmpeg';
import { defaultTools, type ToolSettings } from '../media/ffmpegArgs';
import type { Movement } from '../media/animation';
import type { SourceImage } from './ui';
import { registerPart } from './works';

export type MediaTab = 'convert' | 'enhance' | 'ffmpeg';

export interface EnhancedMovie {
  from: SourceImage;
  /** The settings it was made with. */
  key: string;
  withEffects: boolean;
  /** How `from` moves; null = it stands still. */
  movement: Movement | null;
  /** Frames and length the file should have, and what it really has. */
  wanted: Movement;
  after: Movement;
  image: SourceImage;
}

/** Settings and results of Media Studio; they stay while other tabs are open. */
interface MediaState {
  tab: MediaTab;
  convert: ConvertSettings;
  converted: { from: SourceImage; result: Converted } | null;
  enhance: EnhanceSettings;
  /** Id of the chosen network, or null for ordinary algorithms only. */
  ai: string | null;
  enhanced: { from: SourceImage; key: string; image: SourceImage } | null;
  /** A moving result of Enhance, with or without GIF Effects. */
  enhancedMovie: EnhancedMovie | null;
  tools: ToolSettings;
  files: File[];
  made: OutputFile[];
  /** The frame pressed among many. */
  chosen: OutputFile | null;
  set: (patch: Partial<Omit<MediaState, 'set'>>) => void;
}

export const useMedia = create<MediaState>((set) => ({
  tab: 'convert',
  convert: defaultConvert(),
  converted: null,
  enhance: defaultEnhance(),
  ai: null,
  enhanced: null,
  enhancedMovie: null,
  tools: defaultTools(),
  files: [],
  made: [],
  chosen: null,
  set: (patch) => set(patch),
}));

registerPart<Pick<MediaState, 'convert' | 'enhance' | 'ai'>>('media', {
  read: () => {
    const { convert, enhance, ai } = useMedia.getState();
    return { convert, enhance, ai };
  },
  // Format and quality go on with a new picture; a size in pixels does not.
  write: (saved) =>
    useMedia.setState({
      convert: saved ? { ...defaultConvert(), ...saved.convert } : { ...useMedia.getState().convert, width: 0, height: 0 },
      enhance: { ...defaultEnhance(), ...saved?.enhance },
      ai: saved?.ai ?? null,
    }),
  // An improved picture is not improved once more by itself.
  pass: ({ convert }) => ({ convert: { ...convert, width: 0, height: 0 }, enhance: defaultEnhance(), ai: null }),
  watch: (changed) =>
    void useMedia.subscribe((now, old) => (now.convert !== old.convert || now.enhance !== old.enhance || now.ai !== old.ai) && changed()),
});
