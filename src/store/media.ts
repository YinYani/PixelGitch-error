import { create } from 'zustand';
import { defaultConvert, type Converted, type ConvertSettings } from '../media/convert';
import { defaultEnhance, type EnhanceSettings } from '../media/enhance';
import type { OutputFile } from '../media/ffmpeg';
import { defaultTools, type ToolSettings } from '../media/ffmpegArgs';
import type { SourceImage } from './ui';

export type MediaTab = 'convert' | 'enhance' | 'ffmpeg';

/** Settings and results of Media Studio; they stay while other tabs are open. */
interface MediaState {
  tab: MediaTab;
  convert: ConvertSettings;
  converted: { from: SourceImage; result: Converted } | null;
  enhance: EnhanceSettings;
  /** Id of the chosen network, or null for ordinary algorithms only. */
  ai: string | null;
  enhanced: { from: SourceImage; key: string; image: SourceImage } | null;
  tools: ToolSettings;
  files: File[];
  made: OutputFile[];
  set: (patch: Partial<Omit<MediaState, 'set'>>) => void;
}

export const useMedia = create<MediaState>((set) => ({
  tab: 'convert',
  convert: defaultConvert(),
  converted: null,
  enhance: defaultEnhance(),
  ai: null,
  enhanced: null,
  tools: defaultTools(),
  files: [],
  made: [],
  set: (patch) => set(patch),
}));
