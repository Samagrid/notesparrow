import { useSyncExternalStore } from 'react';
import type { Eraser } from '../ink/page-view.ts';
import type { Figure } from '../ink/shapes.ts';
import type { Pen } from '../ink/stroke.ts';
import { DEFAULT_PAPER } from '../pages/note-doc.ts';
import type { PageSize, Paper } from '../pages/paper.ts';

export type Theme = 'light' | 'dark' | 'device';
export type Accent = 'sparrow' | 'royal' | 'teal' | 'moss' | 'plum' | 'rust' | 'rose' | 'graphite';
export type Sort = 'changed' | 'name' | 'created';

/** Choices kept on this device. */
export interface Settings {
  version: number;
  theme: Theme;
  accent: Accent;
  /** In dark mode, show the pages dark too. */
  darkPaper: boolean;
  calm: boolean;
  textSize: 'small' | 'normal' | 'large';
  sort: Sort;
  dock: 'left' | 'top' | 'right';
  buttonErases: boolean;
  straightens: boolean;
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
  version: 2,
  theme: 'device',
  accent: 'sparrow',
  darkPaper: true,
  calm: false,
  textSize: 'normal',
  sort: 'changed',
  dock: 'top',
  buttonErases: true,
  straightens: true,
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
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    // Ruled paper used to be the default, and was saved without being chosen.
    if (!saved.version && saved.paper?.style === 'ruled') delete saved.paper;
    return { ...DEFAULTS, ...saved, version: DEFAULTS.version };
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

export function onSettings(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

export const useSettings = () => useSyncExternalStore(onSettings, getSettings);
