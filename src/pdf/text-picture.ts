import latinItalic from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-italic.woff2?url';
import latin from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2?url';
import extraItalic from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-ext-wght-italic.woff2?url';
import extra from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2?url';
import { generateHTML } from '@tiptap/core';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { plainText, type TextBox } from '../pages/page-doc.ts';
import { isKnown, TEXT_KIT } from '../ui/text-kit.ts';

const FAMILY = 'Atkinson Hyperlegible Next Variable';
/** Dots per page unit. At 96 units to an inch this is about 290 per inch. */
const SHARP = 3;

export interface Word { text: string; x: number; y: number; w: number; h: number }
export interface TextPicture { png: Uint8Array; w: number; h: number; words: Word[] }

let styles: Promise<string> | null = null;

/** The app's own rules for typed text, with its fonts inside, as a picture cannot load anything. */
async function makeStyles(): Promise<string> {
  const face = async (url: string, style: string, range: string) => {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let raw = '';
    for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return `@font-face{font-family:'${FAMILY}';font-style:${style};font-weight:200 800;src:url(data:font/woff2;base64,${btoa(raw)}) format('woff2');unicode-range:${range}}`;
  };
  const wide = 'U+0100-02FF,U+1E00-1EFF,U+20A0-20C0';
  const basic = 'U+0000-00FF,U+2000-206F,U+20AC,U+2122,U+2190-2193,U+2212';
  const faces = await Promise.all([face(extra, 'normal', wide), face(extraItalic, 'italic', wide), face(latin, 'normal', basic), face(latinItalic, 'italic', basic)]);
  const rules: string[] = [];
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) if (rule.cssText.startsWith('.text-body')) rules.push(rule.cssText);
  }
  return `${faces.join('')}*{box-sizing:border-box}h1,h2,h3,p,ul,ol,pre{margin:0;padding:0}
    .text-body{--ink:#1b2a4a;--quiet:#55627a;color:#1b2a4a;font-family:'${FAMILY}',system-ui,sans-serif}${rules.join('')}`;
}

const picture = (svg: string) => new Promise<HTMLImageElement>((done, failed) => {
  const img = new Image();
  img.onload = () => done(img);
  img.onerror = () => failed(new Error('Typed text could not be drawn'));
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
});

/** Draw a text box, and note where each word is so that the exported text can be found and copied. */
export async function textPicture(box: TextBox, line: number): Promise<TextPicture> {
  const css = await (styles ??= makeStyles());
  let html: string;
  if (isKnown(box.body)) html = generateHTML(yXmlFragmentToProsemirrorJSON(box.body), TEXT_KIT);
  else {
    const p = document.createElement('p');
    p.textContent = plainText(box.body);
    html = p.outerHTML;
  }
  const body = document.createElement('div');
  body.className = 'text-body';
  body.style.cssText = `position:fixed;left:-20000px;top:0;width:${box.w}px;--line:${line}px`;
  body.innerHTML = `<div class="ProseMirror">${html}</div>`;
  // An empty paragraph has no height in a picture unless it holds a line break.
  body.querySelectorAll(':is(p, h1, h2, h3, code):empty').forEach((p) => p.append(document.createElement('br')));
  document.body.append(body);
  try {
    const frame = body.getBoundingClientRect();
    const [w, h] = [Math.ceil(frame.width), Math.ceil(frame.height)];
    const words: Word[] = [];
    const texts = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = texts.currentNode;
      for (const m of node.textContent!.matchAll(/\S+/g)) {
        const range = new Range();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const r = range.getBoundingClientRect();
        if (r.width) words.push({ text: m[0], x: r.x - frame.x, y: r.y - frame.y, w: r.width, h: r.height });
      }
    }
    body.style.cssText = `width:${w}px;--line:${line}px`;
    const inner = new XMLSerializer().serializeToString(body);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * SHARP}" height="${h * SHARP}" viewBox="0 0 ${w} ${h}"><style>${css.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</style><foreignObject width="${w}" height="${h}">${inner}</foreignObject></svg>`;
    const img = await picture(svg);
    const canvas = document.createElement('canvas');
    canvas.width = w * SHARP;
    canvas.height = h * SHARP;
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (!blob) throw new Error('Typed text could not be drawn');
    return { png: new Uint8Array(await blob.arrayBuffer()), w, h, words };
  } finally {
    body.remove();
  }
}
