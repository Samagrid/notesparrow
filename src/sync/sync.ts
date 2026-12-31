import type { Library } from '../library/library.ts';
import { isOpen, onSaved, showRemote } from '../pages/saved-doc.ts';
import { quiet } from '../pdf/quiet.ts';
import type { Storage } from '../storage/storage.ts';
import { troubleOf, type Trouble } from './cloud.ts';
import { SyncEngine, type Previous } from './engine.ts';
import { createAuth, fakeDrive, type Auth } from './google-auth.ts';
import { GoogleDrive } from './google-drive.ts';

export interface SyncStatus {
  /** 'elsewhere' means that another tab of the browser is syncing. */
  state: 'off' | 'working' | 'done' | 'elsewhere' | Trouble;
  /** The Google account's address. */
  address: string;
  message: string;
  /** When everything was last up to date. */
  at: number;
  /** PDFs on their way, with the fraction done. */
  moving: ReadonlyMap<string, number>;
  /** PDFs that this device does not have yet, and those that only it has. */
  missing: ReadonlySet<string>;
  unsent: ReadonlySet<string>;
}

/** Wait for a pause in the writing, but not for long. */
const PAUSE_MS = 8_000;
const LATEST_MS = 25_000;
const LOOK_MS = 30_000;
const LOOK_HIDDEN_MS = 5 * 60_000;
const LAST = 'notesparrow.last-sync';
const AT = 'notesparrow.synced-at';

/** What the tabs of one browser tell each other. */
interface News {
  docs?: string[];
  /** The documents were changed by the user, so they have to be sent. */
  written?: boolean;
  /** The account that is syncing now, or nothing. */
  address?: string;
}

/** Decides when to sync, and tells the screens how it is going. */
export class Sync {
  status: SyncStatus = {
    state: 'off', address: '', message: '', at: Number(localStorage.getItem(AT) ?? 0), moving: new Map(), missing: new Set(), unsent: new Set(),
  };
  /** Called with notes that may look different now. */
  onChanged: (items: string[]) => void = () => {};
  readonly auth: Auth = createAuth();

  private engine: SyncEngine | null = null;
  private drive!: GoogleDrive;
  private running: Promise<void> | null = null;
  private movingFiles = false;
  /** Why PDFs cannot be moved, although notes can. */
  private fileTrouble: Pick<SyncStatus, 'state' | 'message'> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private due = Infinity;
  private firstUnsent = 0;
  private failures = 0;
  private readonly channel = new BroadcastChannel('notesparrow');
  private readonly listeners = new Set<() => void>();

  subscribe = (tell: () => void): (() => void) => {
    this.listeners.add(tell);
    return () => { this.listeners.delete(tell); };
  };

  private tell(change: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...change };
    this.listeners.forEach((l) => l());
  }

  async start(library: Library, storage: Storage): Promise<void> {
    // Tabs of the same browser show each other's changes, and only one of them syncs.
    this.channel.onmessage = async ({ data: { docs, written, address } }: MessageEvent<News>) => {
      if (address !== undefined && !this.engine) this.tell({ state: address ? 'elsewhere' : 'off', address });
      for (const doc of docs ?? []) {
        if (isOpen(storage, doc)) showRemote(storage, doc, (await storage.load(doc)).changes);
      }
      if (written && this.engine) this.saved();
    };
    onSaved.add((doc) => {
      this.channel.postMessage({ docs: [doc], written: true } satisfies News);
      if (this.engine) this.saved();
    });
    this.drive = new GoogleDrive((spoilt) => this.auth.token(spoilt, this.status.address || undefined), fakeDrive ? { base: fakeDrive } : {});
    const engine = new SyncEngine(this.drive, storage, library, {
      received: (docs) => this.channel.postMessage({ docs } satisfies News),
      changed: (items) => this.onChanged(items),
      moved: () => this.tell({ moving: new Map(engine.moving), missing: engine.missing, unsent: engine.unsent }),
      busy: () => quiet.needed(),
    });
    const account = await engine.account();
    if (account) this.tell({ state: 'elsewhere', address: account.name });
    // Only one tab at a time may sync. When it is closed, the next one takes over.
    void navigator.locks.request('notesparrow-sync', () => new Promise(() => {
      this.engine = engine;
      addEventListener('online', () => this.soon(0));
      document.addEventListener('visibilitychange', () => this.soon(0));
      if (this.status.state === 'elsewhere') {
        this.tell({ state: 'working' });
        this.soon(0);
      }
    }));
  }

  /** Ask the user to sign in, and start syncing. False when they decide not to. */
  async connect(): Promise<boolean> {
    const { engine } = this;
    if (!engine) throw new Error('NoteSparrow is open in another tab as well. Close the others, then try again.');
    const { address } = this.status;
    if (!await this.auth.signIn(address || undefined)) return false;
    const account = await this.drive.account();
    const now = await engine.account();
    if (now && now.id !== account.id) {
      await this.auth.forget();
      throw new Error(`Your notes sync with ${now.name}, but you signed in as ${account.name}. Sign in as ${now.name}, or stop syncing first.`);
    }
    await engine.connect(account, JSON.parse(localStorage.getItem(LAST) ?? 'null') as Previous | null);
    this.failures = 0;
    this.tell({ state: 'working', address: account.name, message: '' });
    this.channel.postMessage({ address: account.name } satisfies News);
    this.soon(0);
    return true;
  }

  /** Stop on this device. The notes stay, here and in the drive. */
  async disconnect(): Promise<void> {
    clearTimeout(this.timer);
    this.due = Infinity;
    await this.running;
    const previous = await this.engine?.disconnect();
    if (previous) localStorage.setItem(LAST, JSON.stringify(previous));
    await this.auth.forget();
    this.channel.postMessage({ address: '' } satisfies News);
    this.tell({ state: 'off', address: '', message: '', moving: new Map(), missing: new Set(), unsent: new Set() });
  }

  now(): void {
    this.failures = 0;
    this.soon(0);
  }

  /** Fetch this PDF before any other. */
  want(file: string): void {
    if (!this.engine || this.engine.first === file) return;
    this.engine.first = file;
    if (!this.movingFiles) this.soon(0);
  }

  private saved(): void {
    if (this.status.state === 'off') return;
    const now = Date.now();
    this.firstUnsent ||= now;
    // After a failure, new writing must not make it try more often.
    if (!this.failures) this.soon(Math.min(PAUSE_MS, Math.max(0, this.firstUnsent + LATEST_MS - now)), true);
  }

  private soon(ms: number, later = false): void {
    if (this.status.state === 'off' || !this.engine) return;
    const at = Date.now() + ms;
    // Writing puts off what earlier writing asked for, and nothing puts off anything else.
    if (this.due <= at && !later) return;
    clearTimeout(this.timer);
    this.due = at;
    this.timer = setTimeout(() => {
      this.due = Infinity;
      this.go();
    }, ms);
  }

  private go(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.run().finally(() => {
      this.running = null;
      const rest = this.failures
        ? Math.min(5 * 60_000, 10_000 * 2 ** (this.failures - 1)) : document.hidden ? LOOK_HIDDEN_MS : LOOK_MS;
      this.soon(this.again && !this.failures ? 0 : rest);
      this.again = false;
    });
  }

  private async run(): Promise<void> {
    const engine = this.engine!;
    this.firstUnsent = 0;
    const slow = setTimeout(() => this.tell({ state: 'working' }), this.status.state === 'done' ? 600 : 0);
    try {
      await engine.run();
      clearTimeout(slow);
      this.failures = 0;
      const at = Date.now();
      localStorage.setItem(AT, String(at));
      this.tell({ state: 'done', at, message: '', ...this.fileTrouble });
      void this.moveFiles();
    } catch (error) {
      clearTimeout(slow);
      this.failed(error);
    }
  }

  private async moveFiles(): Promise<void> {
    if (this.movingFiles) return;
    this.movingFiles = true;
    try {
      await this.engine!.moveFiles();
      if (this.fileTrouble && this.status.state === this.fileTrouble.state) this.tell({ state: 'done', message: '' });
      this.fileTrouble = null;
    } catch (error) {
      if (this.status.state === 'off') return;
      this.failed(error);
      this.fileTrouble = { state: this.status.state, message: this.status.message };
    } finally {
      this.movingFiles = false;
    }
  }

  private failed(error: unknown): void {
    const trouble = troubleOf(error);
    if (trouble !== 'offline') console.error('Could not sync', error);
    this.failures++;
    this.tell({ state: trouble, message: error instanceof Error ? error.message : String(error) });
    this.soon(Math.min(5 * 60_000, 10_000 * 2 ** (this.failures - 1)));
  }
}

export const sync = new Sync();
