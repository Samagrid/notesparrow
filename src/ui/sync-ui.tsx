import { Cloud, CloudAlert, CloudCheck, CloudOff, CloudSync } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Item, Library } from '../library/library.ts';
import { sync, type SyncStatus } from '../sync/sync.ts';
import { ConfirmDialog, Dialog, say } from './kit.tsx';

export const useSync = (): SyncStatus => useSyncExternalStore(sync.subscribe, () => sync.status);

const clock = (time: number) => {
  const date = new Date(time);
  const day = date.toDateString() === new Date().toDateString() ? {} : { day: 'numeric', month: 'short' } as const;
  return date.toLocaleString(undefined, { ...day, hour: 'numeric', minute: '2-digit' });
};

/** The state in a few words, for the list of notebooks and the editor. */
function short({ state, at, unsent, missing }: SyncStatus): string {
  switch (state) {
    case 'off': return 'Sync with Google Drive';
    case 'working': return 'Syncing…';
    case 'done': return unsent.size + missing.size ? 'Syncing files…' : `Synced at ${clock(at)}`;
    case 'elsewhere': return 'Synced by another tab';
    case 'offline': return 'Offline, not synced';
    case 'sign-in': return 'Sign in again to sync';
    case 'full': return 'Google Drive is full';
    case 'busy': return 'Google is busy, trying again';
    default: return 'Not synced, see why';
  }
}

const needsUser = ({ state }: SyncStatus) => state === 'sign-in' || state === 'full' || state === 'other' || state === 'gone';

function Face({ status }: { status: SyncStatus }) {
  const { state } = status;
  if (state === 'off') return <Cloud />;
  if (state === 'working') return <CloudSync />;
  if (state === 'done' || state === 'elsewhere') return status.unsent.size + status.missing.size ? <CloudSync /> : <CloudCheck />;
  if (needsUser(status)) return <CloudAlert className="alert" />;
  return <CloudOff />;
}

/** In the list of notebooks: how sync is going, and the way to its window. */
export function SyncRow({ library }: { library: Library }) {
  const status = useSync();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="row" onClick={() => setOpen(true)}><Face status={status} />{short(status)}</button>
      {open && <SyncDialog library={library} onClose={() => setOpen(false)} />}
    </>
  );
}

/** In the editor: the same, as a picture. Not there while sync is off. */
export function SyncButton({ library }: { library: Library }) {
  const status = useSync();
  const [open, setOpen] = useState(false);
  if (status.state === 'off' && !open) return null;
  return (
    <>
      <button className={`icon sync-state ${needsUser(status) ? 'wrong' : ''}`} aria-label={short(status)} title={short(status)} onClick={() => setOpen(true)}>
        <Face status={status} />
      </button>
      {open && <SyncDialog library={library} onClose={() => setOpen(false)} />}
    </>
  );
}

/** What to say about a PDF that is on its way, or not on this device yet. */
export function pdfState(item: Item, { missing, moving }: SyncStatus): string {
  if (!item.file || !missing.has(item.file)) return '';
  const done = moving.get(item.file);
  return done === undefined ? 'Not downloaded yet' : `Downloading, ${Math.round(done * 100)}%`;
}

function explain({ state, at, message }: SyncStatus): string {
  const last = at ? ` Last synced at ${clock(at)}.` : '';
  switch (state) {
    case 'working': return 'Syncing now.';
    case 'done': return `Your notes were synced at ${clock(at)}.`;
    case 'elsewhere': return 'Another NoteSparrow tab in this browser is syncing. What you write here is synced too.';
    case 'offline': return `Google Drive cannot be reached. Your changes are saved on this device and sync when you are online.${last}`;
    case 'sign-in': return `Google needs you to sign in again. Until then your changes are saved on this device only.${last}`;
    case 'full': return `Your Google storage is full, so new changes are saved on this device only. Free some space, then sync again.${last}`;
    case 'busy': return `Google is not answering properly right now. NoteSparrow keeps trying.${last}`;
    default: return `Sync has stopped: ${message} Your changes are saved on this device.${last}`;
  }
}

function SyncDialog({ library, onClose }: { library: Library; onClose: () => void }) {
  const status = useSync();
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState('');
  const on = status.state !== 'off';

  const connect = async () => {
    setProblem('');
    setAsking(true);
    try {
      await sync.connect();
    } catch (error) {
      console.error(error);
      setProblem(say(error));
    } finally {
      setAsking(false);
    }
  };

  if (stopping) {
    return (
      <ConfirmDialog title="Stop syncing on this device?" action="Stop syncing" onClose={() => setStopping(false)}
        onDone={() => void sync.disconnect().catch((error) => setProblem(say(error)))}>
        Your notes stay on this device and in Google Drive. What you write here no longer reaches your other devices.
        {status.missing.size > 0 && ` ${count(status.missing.size)} not downloaded to this device yet.`}
      </ConfirmDialog>
    );
  }
  return (
    <Dialog title={on ? 'Google Drive' : 'Sync with Google Drive'} onClose={onClose}>
      {on ? (
        <>
          <p className="address">{status.address}</p>
          <p role="status">{explain(status)}</p>
          <Pdfs library={library} status={status} />
        </>
      ) : (
        <>
          <p>Have the same notes on all your devices. NoteSparrow keeps them in a folder called “NoteSparrow” in your own Google Drive, and it can only see files that it put there itself.</p>
          {!sync.auth.ready && <p>This copy of NoteSparrow was built without Google sign-in. Its README explains how to add it.</p>}
        </>
      )}
      {asking && <p role="status">{sync.auth.inBrowser ? 'Finish signing in in your browser, then come back here.' : 'Waiting for Google.'}</p>}
      {problem && <p role="alert">{problem}</p>}
      <div className="actions">
        {on && status.state !== 'elsewhere' && <button className="aside" onClick={() => setStopping(true)}>Stop syncing…</button>}
        <button onClick={onClose}>Close</button>
        {!on && <button className="main" disabled={!sync.auth.ready || (asking && !sync.auth.inBrowser)} onClick={() => void connect()}>Sign in with Google</button>}
        {status.state === 'sign-in' && <button className="main" disabled={asking && !sync.auth.inBrowser} onClick={() => void connect()}>Sign in again</button>}
        {on && status.state !== 'elsewhere' && status.state !== 'sign-in' && (
          <button className="main" disabled={status.state === 'working'} onClick={() => sync.now()}>Sync now</button>
        )}
      </div>
    </Dialog>
  );
}

const count = (n: number) => (n === 1 ? '1 PDF or picture is' : `${n} PDFs and pictures are`);

function Pdfs({ library, status: { moving, missing, unsent } }: { library: Library; status: SyncStatus }) {
  const [now] = moving;
  const name = now && library.files().get(now[0])?.items[0]?.name;
  if (!missing.size && !unsent.size) return null;
  return (
    <div className="pdfs-left">
      {missing.size > 0 && <p>{count(missing.size)} not on this device yet.</p>}
      {unsent.size > 0 && <p>{count(unsent.size)} not in Google Drive yet.</p>}
      {now && name && (
        <>
          <p className="note">{missing.has(now[0]) ? 'Downloading' : 'Sending'} “{name}”</p>
          <progress value={now[1]} aria-label="Progress" />
        </>
      )}
    </div>
  );
}

/** Over a PDF whose file has not arrived. */
export function PdfOnItsWay({ file }: { file: string }) {
  const { state, moving } = useSync();
  const done = moving.get(file);
  useEffect(() => sync.want(file), [file, state]);
  return (
    <div className="on-its-way" role="status">
      {state === 'off' ? <p>This PDF’s pages are not on this device. Turn on sync to download them.</p>
        : done === undefined ? <p>This PDF’s pages are not on this device yet. {state === 'offline' ? 'They download when you are online.' : 'They download as soon as they are in Google Drive.'}</p>
          : <><p>Downloading this PDF’s pages</p><progress value={done} aria-label="Progress" /></>}
      <p className="note">You can already write on them.</p>
    </div>
  );
}
