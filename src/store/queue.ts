import { create } from 'zustand';
import type { TextKey } from '../i18n';
import type { ExportSettings } from '../video/export';
import type { Project } from '../video/model';

/** Videos that are to be saved, one after another, each as it was when it was added. */

export interface QueueItem {
  id: string;
  name: string;
  settings: ExportSettings;
  project: Project;
  compId: string;
  status: 'waiting' | 'busy' | 'done' | 'failed' | 'stopped';
  /** Why it failed. */
  text?: TextKey;
}

interface QueueState {
  items: QueueItem[];
  add: (item: QueueItem) => void;
  change: (id: string, patch: Partial<QueueItem>) => void;
  remove: (id: string) => void;
  /** Takes away everything that is over. */
  clear: () => void;
}

export const isOver = ({ status }: QueueItem) => status !== 'waiting' && status !== 'busy';

export const useQueue = create<QueueState>((set) => ({
  items: [],
  add: (item) => set((s) => ({ items: [...s.items, item] })),
  change: (id, patch) => set((s) => ({ items: s.items.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
  remove: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
  clear: () => set((s) => ({ items: s.items.filter((x) => !isOver(x)) })),
}));
