import * as Y from 'yjs';

/** Marks changes the user made, which are the ones undo takes back. */
export const USER = Symbol('user');

/**
 * One undo list for a whole note, although each of its pages is a document of its own. Each step
 * lists the documents it changed.
 */
export class History {
  onChange: () => void = () => {};
  private past: Set<Y.UndoManager>[] = [];
  private future: Set<Y.UndoManager>[] = [];
  private readonly all = new Set<Y.UndoManager>();
  private group: Set<Y.UndoManager> | null = null;
  private moving = false;

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  track(types: Y.AbstractType<any>[], origins: unknown[] = []): void {
    // Typing joins into steps of half a second. Everything else calls step() first.
    const manager = new Y.UndoManager(types, { trackedOrigins: new Set([USER, ...origins]), captureTimeout: 500 });
    this.all.add(manager);
    manager.on('stack-item-added', () => {
      if (this.moving) return;
      this.future = [];
      if (this.group) {
        if (!this.group.size) this.past.push(this.group);
        this.group.add(manager);
      } else {
        this.past.push(new Set([manager]));
      }
      this.onChange();
    });
  }

  /** Start a new step, even if the last change was only a moment ago. */
  cut(): void {
    this.all.forEach((m) => m.stopCapturing());
  }

  /** Make everything done inside `work` one step. */
  step(work: () => void): void {
    this.cut();
    const outer = this.group;
    this.group ??= new Set();
    try {
      work();
    } finally {
      this.group = outer;
      this.cut();
    }
  }

  undo(): void { this.move(this.past, this.future, (m) => m.undo()); }
  redo(): void { this.move(this.future, this.past, (m) => m.redo()); }

  private move(from: Set<Y.UndoManager>[], to: Set<Y.UndoManager>[], work: (m: Y.UndoManager) => void): void {
    const step = from.pop();
    if (!step) return;
    this.moving = true;
    step.forEach(work);
    this.moving = false;
    to.push(step);
    this.onChange();
  }
}
