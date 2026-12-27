import { Trash2 } from 'lucide-react';
import { useEffect, useRef, type PointerEvent } from 'react';
import type { PageView } from '../ink/page-view.ts';
import type { Page } from '../pages/note-doc.ts';
import type { Picture } from '../pages/page-doc.ts';
import { storage } from '../storage/index.ts';
import { loadPicture, type PictureLayer } from './pictures.ts';

const SMALLEST = 24;

/** Around the chosen picture: drag it to move it, or its corner to change its size. */
export function PictureFrame({ view, layer, page, picture, onChange, onDelete }: {
  view: PageView; layer: PictureLayer; page: Page; picture: Picture;
  onChange: (at: Pick<Picture, 'x' | 'y' | 'w' | 'h'>) => void; onDelete: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const place = view.place(page.id);

  useEffect(() => {
    let gone = false;
    void loadPicture(storage, picture.file).then((image) => {
      if (gone || !image) return;
      canvas.current!.width = image.width;
      canvas.current!.height = image.height;
      canvas.current!.getContext('2d')!.drawImage(image, 0, 0);
    }).catch(console.error);
    return () => { gone = true; };
  }, [picture.file]);

  if (!place) return null;

  const drag = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const resize = (e.target as HTMLElement).tagName === 'I';
    const box = frame.current!;
    box.setPointerCapture(e.pointerId);
    const { a: scale } = new DOMMatrix(view.overlay.style.transform);
    const at = { x: picture.x, y: picture.y, w: picture.w, h: picture.h };
    // The page's own picture goes while this one follows the pen.
    layer.hidden = picture.id;
    box.classList.add('moving');
    view.pageReady(page.id);
    box.onpointermove = (m) => {
      const dx = (m.clientX - e.clientX) / scale;
      const dy = (m.clientY - e.clientY) / scale;
      if (resize) {
        const { w, h } = picture;
        const grown = Math.max(SMALLEST / Math.min(w, h), ((w + dx) * w + (h + dy) * h) / (w * w + h * h));
        const k = Math.min(grown, (page.w - picture.x) / w, (page.h - picture.y) / h);
        Object.assign(at, { w: w * k, h: h * k });
      } else {
        at.x = Math.min(page.w - SMALLEST, Math.max(SMALLEST - at.w, picture.x + dx));
        at.y = Math.min(page.h - SMALLEST, Math.max(SMALLEST - at.h, picture.y + dy));
      }
      Object.assign(box.style, { left: `${place.x + at.x}px`, top: `${place.y + at.y}px`, width: `${at.w}px`, height: `${at.h}px` });
    };
    box.onpointerup = box.onpointercancel = () => {
      box.onpointermove = box.onpointerup = box.onpointercancel = null;
      box.classList.remove('moving');
      layer.hidden = '';
      if (at.x !== picture.x || at.y !== picture.y || at.w !== picture.w) onChange(at);
      else view.pageReady(page.id);
    };
  };

  const { x, y, w, h } = picture;
  return (
    <>
      <div ref={frame} className="selection picture" style={{ left: place.x + x, top: place.y + y, width: w, height: h }} onPointerDown={drag}>
        <canvas ref={canvas} /><i />
      </div>
      <div className="selection-bar" style={{ left: place.x + x + w / 2, top: place.y + y + h }} role="toolbar" aria-label="Chosen picture">
        <button className="icon" aria-label="Delete picture" title="Delete picture" onClick={onDelete}><Trash2 /></button>
      </div>
    </>
  );
}
