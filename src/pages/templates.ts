import type { Paper } from './paper.ts';

type Content = { type: string; attrs?: Record<string, unknown>; content?: Content[]; text?: string };

export interface Template {
  id: string;
  name: string;
  about: string;
  paper: Paper;
  /** Text boxes. Places and widths are parts of the page's width, and rows are lines of the paper. */
  boxes: { x: number; row: number; w: number; content: Content[] }[];
}

const words = (text: string): Content[] => (text ? [{ type: 'text', text }] : []);
const line = (text = ''): Content => ({ type: 'paragraph', content: words(text) });
const heading = (level: number, text: string): Content => ({ type: 'heading', attrs: { level }, content: words(text) });
const bullets = (n: number): Content => ({ type: 'bulletList', content: Array.from({ length: n }, () => ({ type: 'listItem', content: [line()] })) });
const checks = (n: number): Content => ({ type: 'taskList', content: Array.from({ length: n }, () => ({ type: 'taskItem', attrs: { checked: false }, content: [line()] })) });
const cell = (content: Content[], type = 'tableCell'): Content => ({ type, content });
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** `today` is the date in words. */
export const templates = (today: string): Template[] => [
  {
    id: 'meeting', name: 'Meeting notes', about: 'Who was there, what was said and what comes next',
    paper: { style: 'ruled', color: 'white', gap: 'medium' },
    boxes: [{ x: 0.08, row: 3, w: 0.84, content: [
      heading(1, 'Meeting'), line(today), heading(2, 'People'), bullets(2), heading(2, 'To discuss'), bullets(3),
      heading(2, 'Notes'), line(), line(), line(), line(), line(), heading(2, 'To do'), checks(3),
    ] }],
  },
  {
    id: 'todo', name: 'To-do list', about: 'A checklist for the day',
    paper: { style: 'ruled', color: 'white', gap: 'medium' },
    boxes: [{ x: 0.08, row: 3, w: 0.84, content: [heading(1, 'To do'), line(today), checks(10)] }],
  },
  {
    id: 'lecture', name: 'Lecture notes', about: 'Questions beside your notes, and a summary below',
    paper: { style: 'cornell', color: 'white', gap: 'medium' },
    boxes: [
      { x: 0.03, row: 1, w: 0.94, content: [heading(1, 'Subject'), line(today)] },
      { x: 0.03, row: 3, w: 0.23, content: [heading(3, 'Questions')] },
      { x: 0.31, row: 3, w: 0.65, content: [heading(3, 'Notes')] },
      { x: 0.03, row: -6, w: 0.94, content: [heading(3, 'Summary')] },
    ],
  },
  {
    id: 'week', name: 'Week plan', about: 'A table with a row for each day',
    paper: { style: 'blank', color: 'white', gap: 'medium' },
    boxes: [{ x: 0.06, row: 2, w: 0.88, content: [
      heading(1, 'This week'),
      { type: 'table', content: [
        { type: 'tableRow', content: ['Day', 'Plan', 'To do'].map((t) => cell([line(t)], 'tableHeader')) },
        ...DAYS.map((day): Content => ({ type: 'tableRow', content: [cell([line(day)]), cell([line(), line()]), cell([checks(1)])] })),
      ] },
      line(),
    ] }],
  },
];
