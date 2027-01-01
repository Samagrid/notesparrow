import { isCalm } from './theme.ts';

const AWAY = 'cubic-bezier(.45, 0, .4, 1)';

/**
 * A notebook's cover grows over the page and swings open on its spine. What is inside is there from
 * the start, and can be used while the cover is still moving.
 */
export function openCover(cover: HTMLElement): void {
  if (isCalm()) return;
  const from = cover.getBoundingClientRect();
  const to = document.querySelector('.content')?.getBoundingClientRect();
  if (!to) return;
  const room = document.createElement('div');
  room.className = 'opening';
  room.setAttribute('aria-hidden', 'true');
  Object.assign(room.style, { left: `${to.x}px`, top: `${to.y}px`, width: `${to.width}px`, height: `${to.height}px` });
  const copy = cover.cloneNode(true) as HTMLElement;
  // As big as it will be in the end, so that it stays sharp.
  const k = Math.max(to.width / from.width, to.height / from.height);
  Object.assign(copy.style, { width: `${from.width}px`, height: `${from.height}px`, zoom: String(k) });
  room.append(copy);
  document.body.append(room);
  const start = `translate(${(from.x - to.x) / k}px, ${(from.y - to.y) / k}px) scale(${1 / k})`;
  copy.animate([
    { transform: start, easing: 'cubic-bezier(.3, .6, .2, 1)' },
    { transform: 'none', offset: 0.5, easing: AWAY },
    { transform: 'rotateY(-105deg)' },
  ], { duration: 520, fill: 'forwards' }).finished.finally(() => room.remove()).catch(() => {});
}
