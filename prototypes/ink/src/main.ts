import { InkPage, type Readings, type Tool } from './ink.ts';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ink = new InkPage(el('stage'));

const tools: Tool[] = ['pen', 'eraser'];
const mark = (tool: Tool) => {
  for (const t of tools) el(t).setAttribute('aria-pressed', String(t === tool));
};
const choose = (tool: Tool) => {
  ink.tool = tool;
  mark(tool);
};
for (const t of tools) el(t).onclick = () => choose(t);

const showZoom = (scale: number) => (el('fit').textContent = `${Math.round(scale * 100)}%`);
ink.onView = showZoom;
el('in').onclick = () => ink.zoomBy(1.25);
el('out').onclick = () => ink.zoomBy(0.8);
el('fit').onclick = () => ink.fit();
ink.fit();

el('test').onclick = () => {
  const open = el('panel').hidden;
  el('panel').hidden = !open;
  el('test').setAttribute('aria-expanded', String(open));
};
el('warning').hidden = window.isSecureContext;

const checkbox = (id: string, change: (on: boolean) => void) => {
  const box = el<HTMLInputElement>(id);
  box.onchange = () => change(box.checked);
};
checkbox('latency', (on) => { ink.setLowLatency(on); show(); });
checkbox('prediction', (on) => { ink.options.prediction = on; });
checkbox('finger', (on) => { ink.options.fingerDraws = on; });
el('clear').onclick = () => ink.clear();

/** Present only inside our Android test app. */
declare const inkTest: undefined | { setMethod(name: string): void; penLog(): string };
const app = typeof inkTest === 'undefined' ? null : inkTest;
const method = el<HTMLSelectElement>('method');
el('method-row').hidden = !app;
method.value = 'ERASER';
method.onchange = () => {
  app?.setMethod(method.value);
  ink.penLog.length = 0;
};

let last: Readings | null = null;
let penButtons = 0;
let holds = 0;
let heldPoints = 0;

function rows(): [string, string][] {
  const r = last;
  const none = '–';
  return [
    ['Input', r?.device ?? none],
    ['Points', r ? String(r.points) : none],
    ['Points per second', r ? String(r.perSecond) : none],
    ['Longest gap', r ? `${r.longestGapMs} ms` : none],
    ['Pen event to drawing', r ? `${r.medianLagMs} ms` : none],
    ['Most points in one event', r ? String(r.mostPerEvent) : none],
    ['Browser prediction', r ? (r.predicted ? 'yes' : 'no') : none],
    ['Pressure range', r ? `${r.pressure[0]} to ${r.pressure[1]}` : none],
    ['Pen button codes seen', penButtons ? String(penButtons) : none],
    ['Side button holds', String(holds)],
    ['Points while held and touching', String(heldPoints)],
    ['Low-latency canvas active', ink.lowLatencyActive ? 'yes' : 'no'],
  ];
}

function show(): void {
  el('readings').replaceChildren(
    ...rows().flatMap(([name, value]) => {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = name;
      dd.textContent = value;
      return [dt, dd];
    }),
  );
}
show();

ink.onReadings = (r) => { last = r; show(); };
ink.onPenButtons = (buttons) => {
  if ((penButtons | buttons) === penButtons) return;
  penButtons |= buttons;
  show();
};

ink.onHeld = (held) => {
  mark(held ? 'eraser' : ink.tool);
  if (held) holds++;
  show();
};
ink.onHeldPoint = () => { heldPoints++; show(); };

el('copy').onclick = async () => {
  const log = app ? `\n\nSide button method: ${method.value}\n\nPage:\n${ink.penLog.join('\n')}\n\nPen:\n${app.penLog()}` : '';
  const text = [...rows(), ['Browser', navigator.userAgent], ['Screen', `${innerWidth}x${innerHeight} @${devicePixelRatio}`]]
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n') + log;
  try {
    await navigator.clipboard.writeText(text);
    el('copy').textContent = 'Copied';
  } catch {
    el('copy').textContent = 'Could not copy';
  }
  setTimeout(() => (el('copy').textContent = 'Copy readings'), 1500);
};
