import { useEffect, useRef, useState } from 'react';
import type { Item } from '../library/library.ts';
import type { Session } from '../pages/session.ts';
import type { PdfPages } from '../pdf/pdf-pages.ts';
import { storage } from '../storage/index.ts';
import { saveFile } from '../storage/save-file.ts';
import { Dialog, say } from './kit.tsx';

/** Makes the PDF, then asks where to save it. */
export function ExportDialog({ item, session, pdf, onClose }: { item: Item; session: Session; pdf: PdfPages | null; onClose: () => void }) {
  const [done, setDone] = useState(0);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState('');
  const started = useRef(false);
  // Characters that Windows or Android do not allow in file names.
  const name = `${item.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').slice(0, 120)}.pdf`;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const { makePdf } = await import('../pdf/export.ts');
        setBytes(await makePdf({ name: item.name, file: item.file, session, pdf, storage, onProgress: setDone }));
      } catch (error) {
        console.error(error);
        setProblem(say(error));
      }
    })();
  }, []);

  const save = async () => {
    try {
      if (await saveFile(name, bytes!)) setSaved(true);
    } catch (error) {
      console.error(error);
      setProblem(`The file could not be saved: ${say(error)}`);
    }
  };

  const size = bytes && (bytes.length < 1e6 ? `${Math.ceil(bytes.length / 1000)} kB` : `${(bytes.length / 1e6).toFixed(1)} MB`);
  return (
    <Dialog title="Save as PDF" onClose={onClose}>
      {problem ? <p role="alert">{problem}</p>
        : saved ? <p role="status">“{name}” is saved.</p>
          : bytes ? <p role="status">“{name}” is ready, {size}. Ink, highlighter and typed text are part of its pages.</p>
            : <><p role="status">Making the PDF…</p><progress value={done} aria-label="Progress" /></>}
      <div className="actions">
        <button onClick={onClose}>{saved || problem ? 'Close' : 'Cancel'}</button>
        {!saved && !problem && <button className="main" disabled={!bytes} onClick={() => void save()}>Save</button>}
      </div>
    </Dialog>
  );
}
