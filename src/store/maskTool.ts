import { create } from 'zustand';

/** What the pointer does with masks in the picture. It is no part of the project. */
interface MaskTool {
  /** The mask whose settings and handles are open. */
  maskId: string | null;
  /** A new path is being drawn: point by point or in one line. */
  drawing: 'pen' | 'line' | null;
  /** The chosen point of a path. */
  point: number | null;
  open: (maskId: string | null) => void;
  draw: (drawing: MaskTool['drawing']) => void;
  pick: (point: number | null) => void;
}

export const useMaskTool = create<MaskTool>((set) => ({
  maskId: null,
  drawing: null,
  point: null,
  open: (maskId) => set({ maskId, point: null, drawing: null }),
  draw: (drawing) => set({ drawing, maskId: null, point: null }),
  pick: (point) => set({ point }),
}));
