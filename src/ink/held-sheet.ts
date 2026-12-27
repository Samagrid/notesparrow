/**
 * Finds the pen while its side button is held in Chrome on Android.
 *
 * Chrome uses a pen stroke made with the button held to select text, and sends the page no pointer
 * events for it. So while the button is held, an invisible sheet of dots covers the page. Chrome
 * selects the dots under the pen, and the end of the selection says where the pen is.
 */
const CELL = 10; // pixels between dots, so positions are right to about half of this

export interface Spot { x: number; y: number }

export class HeldSheet {
  readonly element = document.createElement('div');
  private advance = CELL;

  constructor() {
    this.element.className = 'held-sheet';
    this.element.setAttribute('aria-hidden', 'true');
  }

  get on(): boolean {
    return this.element.classList.contains('on');
  }

  set on(value: boolean) {
    if (value === this.on) return;
    this.element.classList.toggle('on', value);
    if (!value) this.clear();
  }

  resize(w: number, h: number): void {
    const cols = Math.ceil(w / CELL) + 1;
    const rows = Math.ceil(h / CELL) + 1;
    // Every dot counts as a word of its own, so Chrome does not jump ahead to the end of a word.
    const text = '.'.repeat(cols);
    this.element.replaceChildren(...Array.from({ length: rows }, () => {
      const row = document.createElement('div');
      const run = document.createElement('span');
      run.textContent = text;
      row.append(run);
      return row;
    }));
    this.element.style.letterSpacing = '0px';
    const first = this.element.querySelector('span')!;
    this.element.style.letterSpacing = `${CELL - first.getBoundingClientRect().width / cols}px`;
    this.advance = first.getBoundingClientRect().width / cols;
  }

  clear(): void {
    const s = getSelection();
    if (s?.rangeCount && this.element.contains(s.focusNode)) s.removeAllRanges();
  }

  /** Start and end of the current selection, in pixels from the corner of the sheet. */
  read(): { from: Spot; to: Spot } | null {
    const s = getSelection();
    const from = this.spot(s?.anchorNode, s?.anchorOffset);
    const to = this.spot(s?.focusNode, s?.focusOffset);
    return from && to && { from, to };
  }

  private spot(node: Node | null | undefined, offset = 0): Spot | null {
    if (!(node instanceof Text) || !this.element.contains(node)) return null;
    const row = [...this.element.children].indexOf(node.parentElement!.parentElement!);
    return { x: offset * this.advance, y: (row + 0.5) * CELL };
  }
}
