import { create } from 'zustand';
import type { CategoryId } from '../effects/types';
import type { TextKey } from '../i18n';
import type { ImageFormat } from '../media/sniff';

/**
 * The one picture every tab works with. `original` is the file exactly as it came
 * in; `image` is that file decoded at full size; previews and exports are made
 * from it on demand and never written back.
 */
export interface SourceImage {
  original: Blob;
  format: ImageFormat;
  /** Bits per channel in the file; the effects work with 8. */
  bitDepth: number;
  animated: boolean;
  alpha: boolean;
  /** Wide-gamut pictures are processed in Display P3 so that no colour is cut off. */
  colorSpace: PredefinedColorSpace;
  /** The very first picture this one was made from (Media Studio results). */
  parent?: SourceImage;
  /** The decoded original. Never drawn into or modified. */
  image: HTMLImageElement;
  name: string;
  width: number;
  height: number;
}

export type ExportFormat = 'png' | 'jpeg' | 'webp';

export type AppMode = 'editor' | 'backgrounds' | 'gif' | 'media';

interface UiState {
  /** Editor with an image source vs. the standalone background generator. */
  mode: AppMode;
  /** What the Backgrounds tab shows. */
  backgroundTab: 'fractals' | 'styles';
  source: SourceImage | null;
  loadError: TextKey | null;
  category: CategoryId;
  /** null = fit to the view, otherwise display scale of the preview canvas. */
  zoom: number | null;
  compare: boolean;
  split: number;
  holdOriginal: boolean;
  exportFormat: ExportFormat;
  exportQuality: number;
  /** Colour under transparent areas when saving JPEG. */
  exportFill: string;
  /** Lay the loaded picture over a generated background. */
  overlay: boolean;
  /** Size of that picture, % of the background. */
  overlaySize: number;
  exporting: boolean;
  set: (patch: Partial<Omit<UiState, 'set'>>) => void;
}

export const useUi = create<UiState>((set) => ({
  mode: 'editor',
  backgroundTab: 'fractals',
  source: null,
  loadError: null,
  category: 'pixel',
  zoom: null,
  compare: false,
  split: 50,
  holdOriginal: false,
  exportFormat: 'png',
  exportQuality: 92,
  exportFill: '#000000',
  overlay: false,
  overlaySize: 80,
  exporting: false,
  set: (patch) => set(patch),
}));
