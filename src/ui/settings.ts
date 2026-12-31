import { useSyncExternalStore } from 'react';
import type { Eraser } from '../ink/page-view.ts';
import type { Figure } from '../ink/shapes.ts';
import type { Pen } from '../ink/stroke.ts';
import { DEFAULT_PAPER } from '../pages/note-doc.ts';
import type { PageSize, Paper } from '../pages/paper.ts';

/** Choices kept on this device. */
export interface Settings {
  pens: Pen[];
  pen: number;
  eraser: Eraser;
  /** What the shape tool draws. Null works it out from a rough drawing. */
  shape: Figure | null;
  fingerDraws: boolean;
  paper: Paper;
  size: PageSize;
  showPages: boolean;
}

const KEY = 'notesparrow.settings';
const DEFAULTS: Settings = {
  pens: [
    { kind: 'fountain', color: '#1b2a4a', width: 2.6 },
    { kind: 'ballpoint', color: '#c2333b', width: 2 },
    { kind: 'highlighter', color: '#ffe169', width: 20 },
  ],
  pen: 0,
  eraser: { whole: true, size: 11 },
  shape: null,
  fingerDraws: false,
  paper: DEFAULT_PAPER,
  size: 'a4',
  showPages: false,
};

const listeners = new Set<() => void>();
let settings = load();

function load(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

export const getSettings = () => settings;

export function change(update: Partial<Settings>): void {
  settings = { ...settings, ...update };
  localStorage.setItem(KEY, JSON.stringify(settings));
  listeners.forEach((l) => l());
}

export const useSettings = () => useSyncExternalStore((l) => {
  listeners.add(l);
  return () => listeners.delete(l);
}, getSettings);
