import {
  CalendarDays, ChevronLeft, Clock, Globe, ImagePlus, LayoutTemplate, Link2, Omega, SquarePlus, Table, UnfoldVertical,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Menu } from './kit.tsx';
import { keepCursor } from './TextBar.tsx';

const SYMBOLS = [...'→←↑↓↔⇒⇔✓✗★•…–—°′″±×÷=≠≈≤≥<>∞√∑∏∫∂∆∇∈∉⊂∪∩∅∀∃∴∵∠⊥∥%‰½⅓¼¾¹²³αβγδεζηθλμνξπρστφχψωΓΘΛΣΦΨΩ₹€£$¥¢©®™§¶'];
const MOST_ROWS = 6;
const MOST_COLUMNS = 6;

export const dateNow = () => new Date().toLocaleDateString(undefined, { dateStyle: 'long' });
export const timeNow = () => new Date().toLocaleTimeString(undefined, { timeStyle: 'short' });

export interface Inserts {
  text(text: string): void;
  table(rows: number, columns: number): void;
  picture(): void;
  webLink(): void;
  pageLink(): void;
  template(): void;
  space(): void;
}

/** Things to put on the page: where the cursor is, or in the middle of the screen. */
export function InsertMenu({ insert }: { insert: Inserts }) {
  const [part, setPart] = useState<'all' | 'table' | 'symbol'>('all');
  const [size, setSize] = useState([3, 3]);
  const row = (face: ReactNode, name: string, act: () => void) => <button className="row" onClick={act}>{face}{name}</button>;
  return (
    <span {...keepCursor}>
      <Menu label="Insert" face={<SquarePlus />} onOpen={() => setPart('all')}>
        {(close) => {
          const then = (act: () => void) => () => { close(); act(); };
          const back = <button className="row back" onClick={() => setPart('all')}><ChevronLeft />{part === 'table' ? `Table, ${size[0]} by ${size[1]}` : 'Symbol'}</button>;
          if (part === 'table') {
            return (
              <>
                {back}
                <div className="table-size">
                  {Array.from({ length: MOST_ROWS * MOST_COLUMNS }, (_, i) => {
                    const [rows, columns] = [Math.floor(i / MOST_COLUMNS) + 1, i % MOST_COLUMNS + 1];
                    return (
                      <button key={i} aria-label={`${rows} rows, ${columns} columns`} className={rows <= size[0]! && columns <= size[1]! ? 'in' : ''}
                        onPointerEnter={() => setSize([rows, columns])} onFocus={() => setSize([rows, columns])} onClick={then(() => insert.table(rows, columns))} />
                    );
                  })}
                </div>
              </>
            );
          }
          if (part === 'symbol') {
            return (
              <>
                {back}
                {/* Stays open, as symbols often come in groups. */}
                <div className="symbols">{SYMBOLS.map((s) => <button key={s} onClick={() => insert.text(s)}>{s}</button>)}</div>
              </>
            );
          }
          return (
            <>
              {row(<ImagePlus />, 'Picture…', then(insert.picture))}
              {row(<Table />, 'Table…', () => setPart('table'))}
              {row(<CalendarDays />, 'Date', then(() => insert.text(dateNow())))}
              {row(<Clock />, 'Time', then(() => insert.text(timeNow())))}
              {row(<Omega />, 'Symbol…', () => setPart('symbol'))}
              {row(<Globe />, 'Web link…', then(insert.webLink))}
              {row(<Link2 />, 'Link to a page…', then(insert.pageLink))}
              {row(<UnfoldVertical />, 'Extra space', then(insert.space))}
              {row(<LayoutTemplate />, 'Page from a template…', then(insert.template))}
            </>
          );
        }}
      </Menu>
    </span>
  );
}
