// The lines that repeat at the top and bottom of every printed page.
import { type Score, partName, partsOf } from './model';

export interface Row { left: string; middle: string; right: string; size: number; bold: boolean; italic: boolean; first: boolean }
/** swap: left and right change places on even pages, so page numbers stay on the outside of an open book. */
export interface Running { header: Row; footer: Row; swap: boolean }
export const SIDES = ['left', 'middle', 'right'] as const;
export const SIZES = [9, 11, 13];
/** What an arrangement has until someone changes it: page numbers in the outer corners, from the second page on. */
export const USUAL: Running = {
  header: { left: '', middle: '', right: '[page]', size: 11, bold: true, italic: false, first: false },
  footer: { left: '', middle: '', right: '', size: 9, bold: false, italic: false, first: true },
  swap: true,
};
export const FILLS: [string, string][] = [['page', 'Page number'], ['pages', 'Number of pages'], ['title', 'Title'], ['subtitle', 'Subtitle'], ['composer', 'Composer'], ['arranger', 'Arranger'], ['instrument', 'Instrument'], ['date', 'Today’s date'], ['copyright', 'Copyright']];
export const same = (a: Running, b: Running) => JSON.stringify(a) === JSON.stringify(b);

/** Safe to use, whatever file it came from. Nothing when it is just the usual. */
export function tidyRunning(x: unknown): Running | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const row = (r: Partial<Row> | undefined, d: Row): Row => {
    const text = (v: unknown, or: string) => (typeof v === 'string' ? v.replace(/\s/g, ' ').slice(0, 120) : or), flag = (v: unknown, or: boolean) => (typeof v === 'boolean' ? v : or);
    return { left: text(r?.left, d.left), middle: text(r?.middle, d.middle), right: text(r?.right, d.right), size: SIZES.includes(r?.size as number) ? r!.size! : d.size, bold: flag(r?.bold, d.bold), italic: flag(r?.italic, d.italic), first: flag(r?.first, d.first) };
  };
  const q = x as Partial<Running>, out: Running = { header: row(q.header, USUAL.header), footer: row(q.footer, USUAL.footer), swap: typeof q.swap === 'boolean' ? q.swap : true };
  return same(out, USUAL) ? undefined : out;
}

type Info = Record<string, string>;
export function infoOf(s: Score, part = ''): Info {
  const h = s.head ?? {}, parts = partsOf(s);
  return { title: s.title, subtitle: h.subtitle ?? '', composer: s.composer, arranger: h.arranger ?? '', instrument: part || (parts.length === 1 ? partName(s, 0) : ''), date: new Date().toLocaleDateString(undefined, { dateStyle: 'long' }), copyright: (h.copyright ?? '').replace(/\s+/g, ' ') };
}
const fill = (t: string, info: Info) => t.replace(/\[(\w+)\]/g, (all, k: string) => info[k.toLowerCase()] ?? all).trim();
export const mentions = (r: Running, what: string) => [r.header, r.footer].some((x) => SIDES.some((k) => x[k].toLowerCase().includes(`[${what}]`)));

/** What stands at the left, middle and right of this page (0 is the first), or nothing when the line is empty there. */
export function rowOn(r: Running, which: 'header' | 'footer', page: number, pages: number, info: Info): { left: string; middle: string; right: string } | null {
  const x = r[which]; if (!page && !x.first) return null;
  const say = (t: string) => fill(t, { ...info, page: String(page + 1), pages: String(pages) }), turn = r.swap && page % 2 === 1;
  const out = { left: say(turn ? x.right : x.left), middle: say(x.middle), right: say(turn ? x.left : x.right) };
  return out.left || out.middle || out.right ? out : null;
}

/** The same lines for the browser's own printing, which counts the pages itself. */
export function printCss(r: Running, info: Info): string {
  const quote = (t: string) => '"' + t.replace(/["\\<\n\r]/g, (c) => '\\' + c.charCodeAt(0).toString(16) + ' ') + '"';
  const content = (t: string) => fill(t, info).split(/(\[pages?\])/i).filter(Boolean).map((x) => (/^\[pages?\]$/i.test(x) ? `counter(${x.slice(1, -1).toLowerCase()})` : quote(x))).join(' ') || 'none';
  const boxes = (turn: boolean, only?: 'first') => (['header', 'footer'] as const).map((w) => {
    const x = r[w], edge = w === 'header' ? 'top' : 'bottom', look = `font:${x.italic ? 'italic ' : ''}${x.bold ? 'bold ' : ''}${x.size}pt Edwin,serif;color:#000;`;
    if (only) return x.first ? '' : `@${edge}-left{content:none}@${edge}-center{content:none}@${edge}-right{content:none}`;
    return `@${edge}-left{${look}content:${content(turn ? x.right : x.left)}}@${edge}-center{${look}content:${content(x.middle)}}@${edge}-right{${look}content:${content(turn ? x.left : x.right)}}`;
  }).join('');
  return `@page{margin:14mm 12mm;${boxes(false)}}${r.swap ? `@page :left{${boxes(true)}}` : ''}@page :first{${boxes(false, 'first')}}`;
}
