import { create } from 'zustand';
import type { PathPoint } from '../video/drawn';

/** The tool for paths: what is being drawn now, and the point of a finished path that is being changed. */
interface PenState {
  /** Points in pixels of the composition; null = nothing is being drawn. */
  points: readonly PathPoint[] | null;
  chosen: { layer: string; point: number } | null;
  set: (patch: Partial<Pick<PenState, 'points' | 'chosen'>>) => void;
}

export const usePen = create<PenState>((set) => ({ points: null, chosen: null, set: (patch) => set(patch) }));
