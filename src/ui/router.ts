import { useSyncExternalStore } from 'react';

/** Where the user is. It is kept in the address, so Back works in browsers and on Android. */
export type Route =
  | { at: 'home' }
  | { at: 'folder'; id: string }
  | { at: 'trash' }
  | { at: 'note'; id: string; page?: string; find?: string };

export function pathTo(route: Route): string {
  switch (route.at) {
    case 'home': return '#/';
    case 'folder': return `#/folder/${route.id}`;
    case 'trash': return '#/trash';
    case 'note': return `#/note/${[route.id, route.page, route.find && encodeURIComponent(route.find)].filter(Boolean).join('/')}`;
  }
}

export function parse(hash: string): Route {
  const [at, id, page, find] = hash.replace(/^#\//, '').split('/');
  if (at === 'folder' && id) return { at, id };
  if (at === 'trash') return { at };
  if (at === 'note' && id) return { at, id, page, find: find && decodeURIComponent(find) };
  return { at: 'home' };
}

let seen = '';
let route: Route = { at: 'home' };
const current = () => {
  if (location.hash !== seen) route = parse(seen = location.hash);
  return route;
};

export const useRoute = () => useSyncExternalStore((tell) => {
  addEventListener('hashchange', tell);
  return () => removeEventListener('hashchange', tell);
}, current);

export const go = (to: Route) => { location.hash = pathTo(to); };

/** Change the address without adding a step to Back. */
export const replaceRoute = (to: Route) => location.replace(pathTo(to));
