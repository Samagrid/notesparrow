import { Check, ChevronLeft, Cloud, Info, Keyboard, MoveLeft, MoveRight, NotebookText, Palette, PenLine, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Library } from '../library/library.ts';
import { PaperChoices } from './dialogs.tsx';
import { Menu, say, Segments, Switch } from './kit.tsx';
import { openOutside } from './outside.ts';
import { pathTo } from './router.ts';
import { change, useSettings, type Accent, type Theme } from './settings.ts';
import { SyncControls } from './sync-ui.tsx';
import { ACCENTS, recolour } from './theme.ts';
import { anotherPen, kindName, MAX_PENS, PenEditor, PenPicture, thickness } from './ToolTray.tsx';

const SECTIONS = [
  { id: 'appearance', name: 'Appearance', face: Palette },
  { id: 'pens', name: 'Pens and writing', face: PenLine },
  { id: 'paper', name: 'Paper', face: NotebookText },
  { id: 'sync', name: 'Sync', face: Cloud },
  { id: 'shortcuts', name: 'Shortcuts', face: Keyboard },
  { id: 'about', name: 'About', face: Info },
] as const;

export function SettingsView({ library, section }: { library: Library; section?: string }) {
  const now = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  return (
    <div className={`settings ${section ? 'in-section' : ''}`}>
      <div className="settings-list">
        <h1>Settings</h1>
        <nav aria-label="Settings">
          {SECTIONS.map(({ id, name, face: Face }) => (
            <a key={id} className="row" aria-current={id === now.id ? 'page' : undefined} href={pathTo({ at: 'settings', section: id })}><Face />{name}</a>
          ))}
        </nav>
      </div>
      <div className="settings-page" key={now.id}>
        <h1 className="section-name"><a className="up icon" aria-label="All settings" href={pathTo({ at: 'settings' })}><ChevronLeft /></a>{now.name}</h1>
        {now.id === 'appearance' ? <Appearance /> : now.id === 'pens' ? <Pens /> : now.id === 'paper' ? <PaperPage />
          : now.id === 'sync' ? <SyncPage library={library} /> : now.id === 'shortcuts' ? <Shortcuts /> : <About />}
      </div>
    </div>
  );
}

const Setting = ({ name, about, children }: { name: string; about: string; children: ReactNode }) => (
  <div className="setting">
    <div><h3>{name}</h3><p className="note">{about}</p></div>
    {children}
  </div>
);

// ------------------------------------------------------------------ appearance

const THEMES: { id: Theme; name: string }[] = [
  { id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }, { id: 'device', name: 'Match device' },
];

/** A little drawing of the app in one theme. */
const ThemePicture = ({ dark }: { dark: boolean }) => {
  const c = dark ? ['#1d1534', '#17102b', '#3a3058', '#ffb169', '#fff', '#221a3a', '#dad4ff'] : ['#f2f0f7', '#fbfafd', '#e0dcea', '#17102b', '#17102b', '#fffffe', '#24305e'];
  return (
    <svg viewBox="0 0 232 136" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path fill={c[1]} d="M0 0h232v136H0z" /><path fill={c[0]} d="M0 0h63v136H0z" />
      <rect x="8" y="10" width="47" height="8" rx="4" fill={c[3]} />
      <path stroke={c[2]} strokeWidth="5" strokeLinecap="round" d="M10.500 29h42M10.500 43h42M10.500 57h42" />
      <rect x="77" y="12" width="83" height="8" rx="4" fill={c[4]} />
      <path fill={c[5]} stroke={c[2]} d="M77.500 32.500h73V137h-73z" />
      <path stroke={c[6]} strokeWidth="2.500" strokeLinecap="round" d="M85 48h37M85 58h45M85 68h31" />
      <rect x="156" y="32" width="26" height="36" rx="4" fill="#5f8a5b" /><rect x="188" y="32" width="26" height="36" rx="4" fill="#eba338" />
    </svg>
  );
};

const Bottle = ({ color }: { color: string }) => (
  <svg viewBox="0 0 60 72" width="60" height="72" aria-hidden="true">
    <path className="cap" d="M20 0h20q3 0 3 3v12H17V3q0-3 3-3Z" /><path className="neck" d="M22 15h16v6H22Z" />
    <path className="glass" d="M14 20h32q12 2 12 14v26q0 11-11 11H13Q2 71 2 60V34q0-12 12-14Z" />
    <path fill={color} d="M6 37q12-4 24 0t24-1v23q0 8-8 8H14q-8 0-8-8Z" />
    <rect x="10" y="42" width="4" height="18" rx="2" fill="#fff" opacity=".35" />
  </svg>
);

function Appearance() {
  const s = useSettings();
  return (
    <>
      <h2 id="theme">Theme</h2>
      <div className="themes" role="group" aria-labelledby="theme">
        {THEMES.map(({ id, name }) => (
          <button key={id} aria-pressed={s.theme === id} onClick={(e) => recolour(e.currentTarget, { theme: id })}>
            <span className="theme-picture">
              <ThemePicture dark={id === 'dark'} />
              {id === 'device' && <span className="half"><ThemePicture dark /></span>}
            </span>
            <span className="theme-name">{name}{s.theme === id && <Check />}</span>
          </button>
        ))}
      </div>
      <h2 id="accent">Accent ink</h2>
      <p className="note">Colours the buttons, the chosen row and links. Your notes keep their own colours.</p>
      <div className="bottles" role="group" aria-labelledby="accent">
        {(Object.keys(ACCENTS) as Accent[]).map((id) => (
          <button key={id} aria-pressed={s.accent === id} onClick={(e) => recolour(e.currentTarget, { accent: id })}>
            <Bottle color={ACCENTS[id].colors[0]} />{ACCENTS[id].name}
          </button>
        ))}
      </div>
      <Setting name="Pages in dark mode" about="Your notes stay as you wrote them, only the view changes. PDFs always keep their own colours.">
        <Segments label="Pages in dark mode" value={s.darkPaper ? 'dark' : 'white'} options={[{ id: 'dark', name: 'Dark paper' }, { id: 'white', name: 'White paper' }]} onChange={(v) => change({ darkPaper: v === 'dark' })} />
      </Setting>
      <Setting name="Movement" about="Pens lift, covers open and panels slide">
        <Segments label="Movement" value={s.calm ? 'less' : 'full'} options={[{ id: 'full', name: 'Full' }, { id: 'less', name: 'Reduced' }]} onChange={(v) => change({ calm: v === 'less' })} />
      </Setting>
      <Setting name="Text size" about="Menus and lists, not what is on your pages">
        <Segments label="Text size" value={s.textSize} options={[{ id: 'small', name: 'Small' }, { id: 'normal', name: 'Normal' }, { id: 'large', name: 'Large' }]} onChange={(textSize) => change({ textSize })} />
      </Setting>
    </>
  );
}

// ------------------------------------------------------------------------ pens

function Pens() {
  const s = useSettings();
  const { pens } = s;
  const shift = (from: number, to: number) => {
    const order = pens.map((_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    change({ pens: order.map((i) => pens[i]!), pen: order.indexOf(s.pen) });
  };
  // A menu belongs to its place, so it has to follow the pen that is moved.
  const [open, setOpen] = useState(-1);
  return (
    <>
      <h2>Your pens</h2>
      <p className="note">Up to six. Choose one to change it or move it.</p>
      <div className="pen-cards">
        {pens.map((pen, i) => (
          <Menu key={i} align="start" className="pen-card" label={`${kindName(pen.kind)}, ${thickness(pen.width)}. Change it`} open={open === i} onOpen={(now) => setOpen(now ? i : -1)}
            face={<><PenPicture pen={pen} /><b>{kindName(pen.kind)}</b><span className="note">{thickness(pen.width)}</span></>}>
            <PenEditor pen={pen} only={pens.length === 1} onChange={(p) => change({ pens: pens.map((old, n) => (n === i ? p : old)) })}
              onRemove={() => { setOpen(-1); change({ pens: pens.filter((_, n) => n !== i), pen: 0 }); }}>
              <div className="shift">
                <button className="lined" disabled={!i} onClick={() => { shift(i, i - 1); setOpen(i - 1); }}><MoveLeft />Move left</button>
                <button className="lined" disabled={i === pens.length - 1} onClick={() => { shift(i, i + 1); setOpen(i + 1); }}>Move right<MoveRight /></button>
              </div>
            </PenEditor>
          </Menu>
        ))}
        {pens.length < MAX_PENS && <button className="pen-card new-pen" onClick={() => { change({ pens: [...pens, anotherPen(pens)] }); setOpen(pens.length); }}><Plus />Add a pen</button>}
      </div>
      <h2>Writing</h2>
      <Setting name="Draw with a finger" about="When off, a finger scrolls and only the pen writes">
        <Switch label="Draw with a finger" on={s.fingerDraws} onChange={(fingerDraws) => change({ fingerDraws })} />
      </Setting>
      <Setting name="Hold the pen button to erase" about="Let go to write again">
        <Switch label="Hold the pen button to erase" on={s.buttonErases} onChange={(buttonErases) => change({ buttonErases })} />
      </Setting>
      <Setting name="Eraser" about="Rub out parts of a line, or the whole line at once">
        <Segments label="Eraser" value={s.eraser.whole ? 'whole' : 'part'} options={[{ id: 'part', name: 'Part' }, { id: 'whole', name: 'Whole line' }]} onChange={(v) => change({ eraser: { ...s.eraser, whole: v === 'whole' } })} />
      </Setting>
      <Setting name="Straighten shapes" about="Hold still at the end of a line to make it neat">
        <Switch label="Straighten shapes" on={s.straightens} onChange={(straightens) => change({ straightens })} />
      </Setting>
      <Setting name="Where the pens sit" about="On a wide screen, they can also stand at the side, near your hand">
        <Segments label="Where the pens sit" value={s.dock} options={[{ id: 'left', name: 'Left' }, { id: 'top', name: 'Top' }, { id: 'right', name: 'Right' }]} onChange={(dock) => change({ dock })} />
      </Setting>
    </>
  );
}

function PaperPage() {
  const { paper, size } = useSettings();
  return (
    <>
      <h2>Paper for new notes</h2>
      <p className="note">Notes you already have keep their paper. To change it there, open the note’s menu and choose Paper.</p>
      <div className="paper-page"><PaperChoices paper={paper} size={size} onPaper={(p) => change({ paper: p })} onSize={(s) => change({ size: s })} /></div>
    </>
  );
}

function SyncPage({ library }: { library: Library }) {
  return (
    <>
      <h2>Google Drive</h2>
      <div className="card"><SyncControls library={library} /></div>
      <p className="note wide-note">Your notes always stay on this device too, so you can read and write without the internet.</p>
    </>
  );
}

// ------------------------------------------------------------------- shortcuts

const KEYS: [string, [string, string][]][] = [
  ['Among your notes', [['Search', 'Ctrl K']]],
  ['In a note', [
    ['Undo', 'Ctrl Z'], ['Redo', 'Ctrl Y'], ['Find in this note', 'Ctrl F'], ['Zoom in or out', 'Ctrl + or −'], ['Fit the page to the screen', 'Ctrl 0'],
    ['Full page view', 'F11'], ['Next or previous screen', 'Page Down or Page Up'], ['First or last page', 'Home or End'],
  ]],
  ['Tools', [['Pen', 'P'], ['Eraser', 'E'], ['Select', 'L'], ['Type', 'T'], ['Shapes', 'S'], ['Move the page', 'H']]],
  ['Selected ink', [['Copy, cut or paste', 'Ctrl C, X or V'], ['Duplicate', 'Ctrl D'], ['Delete', 'Delete']]],
  ['While typing', [
    ['To do', 'Ctrl 1'], ['Other tags', 'Ctrl 2 to 7'],
    ['Bold, italic or underline', 'Ctrl B, I or U'], ['Web link', 'Ctrl K'], ['Add the date', 'Alt Shift D'], ['Add the time', 'Alt Shift T'], ['Add the date and time', 'Alt Shift F'],
    ['Move a line in or out', 'Tab or Shift Tab'],
  ]],
];

const Shortcuts = () => (
  <>
    {KEYS.map(([group, keys]) => (
      <section key={group}>
        <h2>{group}</h2>
        <dl className="keys">{keys.map(([name, press]) => <div key={name}><dt>{name}</dt><dd className="key">{press}</dd></div>)}</dl>
      </section>
    ))}
  </>
);

const SOURCE = 'https://github.com/Samagrid/notesparrow';

function About() {
  const [problem, setProblem] = useState('');
  const open = (url: string) => () => void openOutside(url).catch((error) => setProblem(say(error)));
  return (
    <div className="about">
      <img className="app-icon" src="/icon.svg" alt="" width="84" height="84" />
      <h2>NoteSparrow</h2>
      <p className="note">Version {__VERSION__}</p>
      <p>Handwriting, typed notes and PDFs in one place, on all your devices. Your notes stay on your device and in your own cloud storage, not with us.</p>
      <p>NoteSparrow is free software under the AGPL 3.0 licence. Anyone may read, use and improve its code.</p>
      <div className="actions start">
        <button className="lined" onClick={open(SOURCE)}>See the code</button>
        <button className="lined" onClick={open(`${SOURCE}/issues`)}>Report a problem</button>
      </div>
      {problem && <p role="alert">{problem}</p>}
      <p className="note">Typefaces: Atkinson Hyperlegible Next and Fredoka, both under the SIL Open Font License. Icons: Lucide.</p>
    </div>
  );
}
