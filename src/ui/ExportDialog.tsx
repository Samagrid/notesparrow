import { useEffect, useRef, useState } from 'react';
import type { Item } from '../library/library.ts';
import type { Session } from '../pages/session.ts';
import type { PdfPages } from '../pdf/pdf-pages.ts';
import { storage } from '../storage/index.ts';
import { choosePlace, type Saved } from '../storage/save-file.ts';
import { Dialog, say } from './kit.tsx';

type Step = 'choosing' | 'making' | 'saving' | 'saved';

/** Finds out where to save, then makes the PDF and saves it there. */
export function ExportDialog({ item, session, pdf, onClose }: { item: Item; session: Session; pdf: PdfPages | null; onClose: () => void }) {
  const [step, setStep] = useState<Step>('choosing');
  const [done, setDone] = useState(0);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [problem, setProblem] = useState('');
  const started = useRef(false);
  const open = useRef(true);
  // Characters that Windows or Android do not allow in file names.
  const name = `${item.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').slice(0, 120)}.pdf`;

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const save = await choosePlace(name, storage);
        if (!open.current) return;
        if (!save) return onClose();
        setStep('making');
        const { makePdf } = await import('../pdf/export.ts');
        const made = await makePdf({ name: item.name, file: item.file, session, pdf, storage, onProgress: setDone });
        if (!open.current) return;
        setStep('saving');
        setSaved(await save(made));
        setStep('saved');
      } catch (error) {
        console.error(error);
        setProblem(`The PDF could not be saved. ${say(error)}`);
      }
    })();
  }, []);

  const over = step === 'saved' || problem;
  return (
    <Dialog title="Save as PDF" onClose={onClose}>
      {problem ? <p role="alert">{problem}</p>
        : step === 'choosing' ? <p role="status">Choose where to save “{name}”.</p>
          : step === 'saved' ? <p role="status">“{saved?.name || name}” is saved{saved && ` in ${saved.folder}`}, with your ink, highlighter and typed text on its pages.</p>
            : (
              <>
                <p role="status">{step === 'making' ? `Making “${name}”…` : `Saving “${name}”…`}</p>
                <progress value={step === 'making' ? done : undefined} aria-label="Progress" />
              </>
            )}
      <div className="actions">
        {over ? <button className="main" onClick={onClose}>Close</button>
          : <button disabled={step === 'saving'} onClick={onClose}>Cancel</button>}
      </div>
    </Dialog>
  );
}
