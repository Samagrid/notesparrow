import { useSyncExternalStore } from 'react';
import { shade } from '../ink/shade.ts';
import { change, getSettings, onSettings, type Accent, type Settings } from './settings.ts';

/** Each ink: the accent and the soft colour behind what is chosen, for light and for dark mode. */
export const ACCENTS: Record<Accent, { name: string; colors: [string, string, string, string] }> = {
  sparrow: { name: 'Sparrow', colors: ['#17102b', '#ffe4ca', '#ffb169', '#3b2c57'] },
  royal: { name: 'Royal', colors: ['#2f4bd8', '#e0e6ff', '#97a9ff', '#2a3670'] },
  teal: { name: 'Teal', colors: ['#0b7772', '#d6f0ed', '#5ccfc6', '#153f3e'] },
  moss: { name: 'Moss', colors: ['#47752a', '#e3f0d8', '#a6d184', '#2b4222'] },
  plum: { name: 'Plum', colors: ['#8439a3', '#f2e3f8', '#d8a3ee', '#45295a'] },
  rust: { name: 'Rust', colors: ['#af441b', '#fbe5db', '#f7a683', '#54301f'] },
  rose: { name: 'Rose', colors: ['#bc2d66', '#fbe0ea', '#ff9fc0', '#592439'] },
  graphite: { name: 'Graphite', colors: ['#434c61', '#e4e8f0', '#bcc5da', '#353d50'] },
};

const TEXT = { small: 14.5, normal: 16, large: 18 };
const deviceDark = matchMedia('(prefers-color-scheme: dark)');
const deviceCalm = matchMedia('(prefers-reduced-motion: reduce)');
const root = document.documentElement;
const listeners = new Set<() => void>();

const isDark = ({ theme } = getSettings()) => (theme === 'device' ? deviceDark.matches : theme === 'dark');
export const isCalm = () => getSettings().calm || deviceCalm.matches;

function apply(): void {
  const settings = getSettings();
  const dark = isDark(settings);
  const [light, lightSoft, bright, darkSoft] = (ACCENTS[settings.accent] ?? ACCENTS.sparrow).colors;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.toggleAttribute('data-calm', isCalm());
  root.style.setProperty('--accent', dark ? bright : light);
  root.style.setProperty('--soft', dark ? darkSoft : lightSoft);
  root.style.fontSize = `${TEXT[settings.textSize]}px`;
  const now = {
    dark: dark && settings.darkPaper,
    desk: dark ? '#0e0a1a' : '#e7e4ee',
    edge: dark ? '#3a3058' : '#d3cfe0',
    mark: dark && settings.darkPaper ? '#6b5a1c' : '#ffd98a',
  };
  const same = (Object.keys(now) as (keyof typeof now)[]).every((k) => now[k] === shade[k]);
  Object.assign(shade, now);
  if (!same) listeners.forEach((tell) => tell());
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#17102b' : '#fbfafd');
  bars.set(dark);
}

/** The window's own frame, and the icons in Android's status bar, follow the theme too. */
const bars = {
  last: '',
  set(dark: boolean) {
    const now = `${getSettings().theme} ${dark}`;
    if (this.last === now) return;
    this.last = now;
    (window as { AndroidBars?: { dark(on: boolean): void } }).AndroidBars?.dark(dark);
    if (!('__TAURI_INTERNALS__' in window) || /android/i.test(navigator.userAgent)) return;
    void import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(getSettings().theme === 'device' ? null : dark ? 'dark' : 'light'))
      .catch((error) => console.warn('The window frame keeps its colour', error));
  },
};

export function startTheme(): void {
  apply();
  onSettings(apply);
  deviceDark.addEventListener('change', apply);
  deviceCalm.addEventListener('change', apply);
}

/** When the pages have to be drawn in other colours. */
export function onShade(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

/** True while pages are shown dark. */
export const useShade = () => useSyncExternalStore(onShade, () => shade.dark);

/** Change how the app looks. The new colours spread from what was pressed, like a drop of ink. */
export function recolour(from: Element, update: Partial<Settings>): void {
  if (isCalm() || !document.startViewTransition) return change(update);
  const b = from.getBoundingClientRect();
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add('spreading'); // everything takes its new colour at once: only the edge moves
  const spread = document.startViewTransition(() => change(update));
  spread.ready.then(() => root.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
    { duration: 440, easing: 'cubic-bezier(.4, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' },
  ), () => {});
  void spread.finished.finally(() => root.classList.remove('spreading'));
}
