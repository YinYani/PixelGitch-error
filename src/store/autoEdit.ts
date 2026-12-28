import { create } from 'zustand';
import type { StyleId } from '../video/auto/styles';

export const AUTO_SECONDS = [15, 30, 60] as const;

/** Settings of Auto Edit. They stay while another tab is open. */
interface AutoEditState {
  seconds: (typeof AUTO_SECONDS)[number];
  style: StyleId;
  /** Id of the asset, null = without music; undefined = nothing is chosen yet, the first sound is taken. */
  music?: string | null;
  set: (patch: Partial<Pick<AutoEditState, 'seconds' | 'style' | 'music'>>) => void;
}

export const useAutoEdit = create<AutoEditState>((set) => ({ seconds: 15, style: 'glitch', set: (patch) => set(patch) }));
