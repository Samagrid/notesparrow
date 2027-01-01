const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const DAY = 86_400_000;

const dayOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** How long ago something was, in the words people use: “5 minutes ago”, “yesterday”, “Tuesday”, “18 December”. */
export function ago(time: number, now = Date.now()): string {
  const date = new Date(time);
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const days = Math.round((dayOf(new Date(now)) - dayOf(date)) / DAY);
  if (days <= 0) return relative.format(-Math.floor(minutes / 60), 'hour');
  if (days === 1) return relative.format(-1, 'day');
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: 'long' });
  const year = date.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: year ? 'short' : 'long', year });
}

/** For the start of a line or a label. */
export const capital = (words: string) => words.charAt(0).toLocaleUpperCase() + words.slice(1);
