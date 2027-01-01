import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

/** A button that opens a small panel. The panel closes on a tap elsewhere, Escape or a choice. */
export function Menu({ label, className = 'icon', face, children, align = 'end', open: forced, onOpen }: {
  label: string;
  className?: string;
  face: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'start' | 'end' | 'center';
  open?: boolean;
  onOpen?: (open: boolean) => void;
}) {
  const [own, setOwn] = useState(false);
  const open = forced ?? own;
  const setOpen = (now: boolean) => {
    setOwn(now);
    onOpen?.(now);
  };
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    // Shown above everything, so that no scrolling list can cut it off.
    const p = panel.current!;
    p.showPopover();
    const place = () => {
      const b = button.current!.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = p;
      const left = align === 'end' ? b.right - w : align === 'start' ? b.left : (b.left + b.right - w) / 2;
      // The chosen pen sticks out, and should stay in sight.
      const gap = button.current!.classList.contains('tool') ? 34 : 8;
      const below = b.bottom + gap + h <= innerHeight - 8;
      const side = button.current!.closest('.dock-left, .dock-right') && button.current!.closest('.tray') && innerWidth > 860;
      const x = !side ? left : b.left < innerWidth / 2 ? b.right + gap : b.left - gap - w;
      const y = side ? Math.min(innerHeight - 8 - h, b.top - 12) : below ? b.bottom + gap : b.top - gap - h;
      p.style.left = `${Math.max(8, Math.min(innerWidth - 8 - w, x))}px`;
      p.style.top = `${Math.max(8, y)}px`;
      // It grows out of its button.
      p.style.transformOrigin = `${b.left + b.width / 2 - p.offsetLeft}px ${b.top + b.height / 2 - p.offsetTop}px`;
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(p);
    addEventListener('resize', place);
    addEventListener('pointerdown', outside, true);
    addEventListener('keydown', key);
    return () => {
      resized.disconnect();
      removeEventListener('resize', place);
      removeEventListener('pointerdown', outside, true);
      removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div className="menu" ref={box}>
      <button ref={button} className={className} aria-label={label} title={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {face}
      </button>
      {open && (
        <div id={id} ref={panel} popover="manual" className="panel">
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}

export function Dialog({ title, children, onClose, wide }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} className={wide ? 'wide' : ''} aria-labelledby={id} onClose={onClose}
      onPointerDown={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
      <div className="sheet">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

export function NameDialog({ title, action, start = '', onDone, onClose }: {
  title: string; action: string; start?: string; onDone: (name: string) => void; onClose: () => void;
}) {
  const [name, setName] = useState(start);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onDone(name.trim());
    onClose();
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">Name
          <input autoFocus value={name} maxLength={200} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="main" disabled={!name.trim()}>{action}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function ConfirmDialog({ title, children, action, onDone, onClose }: {
  title: string; children: ReactNode; action: string; onDone: () => void; onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{children}</p>
      <div className="actions">
        <button autoFocus onClick={onClose}>Cancel</button>
        <button className="danger" onClick={() => { onDone(); onClose(); }}>{action}</button>
      </div>
    </Dialog>
  );
}

/** A few short choices in one track, where the chosen one is raised. */
export function Segments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { id: T; name: string }[]; onChange: (value: T) => void;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>{o.name}</button>)}
    </div>
  );
}

export const Switch = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <input type="checkbox" role="switch" className="switch" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} />
);

/** One choice from a few, shown side by side. */
export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { id: T; name: string; face?: ReactNode }[]; onChange: (value: T) => void;
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      <span className="choice-label">{label}</span>
      <div className="choice-options">
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={o.id === value} className={o.face ? 'faced' : ''} onClick={() => onChange(o.id)}>
            {o.face}{o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

export const say = (error: unknown) => (error instanceof Error ? error.message : String(error));
