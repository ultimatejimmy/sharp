import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { FILLS, infoOf, type Row, type Running, rowOn, same, SIDES, SIZES, USUAL } from '../running';
import { Pick, Sheet, Switch, useStore } from './parts';

const NAMES = { left: 'Left', middle: 'Middle', right: 'Right' };

/** The lines at the top and bottom of every page. */
export function RunningSheet({ part, onClose }: { part: string; onClose: () => void }) {
  const s = useStore(), score = s.score!, r = score.running ?? USUAL, [which, setWhich] = useState<'header' | 'footer'>('header'), row = r[which];
  const everywhere = !!s.set.running && same(s.set.running, r);
  const save = (next: Running) => { s.running(next); if (everywhere) s.change({ running: same(next, USUAL) ? undefined : next }); };
  const put = (p: Partial<Row>) => save({ ...r, [which]: { ...row, ...p } });
  // The buttons write into the box that was touched last, where its cursor was.
  const boxes = useRef<Partial<Record<(typeof SIDES)[number], HTMLInputElement | null>>>({}), [last, setLast] = useState<(typeof SIDES)[number]>('middle'), caret = useRef<number | null>(null);
  const insert = (word: string) => {
    const box = boxes.current[last]!, t = row[last], on = document.activeElement === box, a = on ? box.selectionStart ?? t.length : t.length, b = on ? box.selectionEnd ?? a : t.length;
    const add = (/[\p{L}\p{N}\],.;:]$/u.test(t.slice(0, a)) ? ' ' : '') + `[${word}]`;
    if (t.length - (b - a) + add.length > 120) return;
    if (on) caret.current = a + add.length;
    put({ [last]: t.slice(0, a) + add + t.slice(b) });
  };
  useLayoutEffect(() => { if (caret.current !== null) { boxes.current[last]!.setSelectionRange(caret.current, caret.current); caret.current = null; } });
  const info = infoOf(score, part), pages = Math.max(2, Math.ceil(score.measures / 22));
  const strip = (w: 'header' | 'footer', page: number) => {
    const x = rowOn(r, w, page, pages, info), q = r[w];
    return <div class={'strip' + (w === which ? ' on' : '')} style={{ fontSize: `${q.size}px`, fontWeight: q.bold ? 700 : 400, fontStyle: q.italic ? 'italic' : 'normal' }}>{SIDES.map((k) => <span key={k}>{x?.[k]}</span>)}</div>;
  };
  return (
    <Sheet title="Header and footer" onClose={onClose} actions={<button class="btn main" onClick={(e) => e.currentTarget.closest('dialog')!.close()}>Done</button>}>
      <p class="soft">These lines repeat on every page when you print or save a PDF.</p>
      <div class="minis" aria-hidden="true">{[0, 1].map((p) => <figure key={p}><div class="mini">{strip('header', p)}<div class="lines">{!p && <b>{score.title}</b>}<i /><i /></div>{strip('footer', p)}</div><figcaption>{p ? 'Page 2' : 'First page'}</figcaption></figure>)}</div>
      <Pick label="Which line to change" wide value={which} options={[['header', 'Header (top)'], ['footer', 'Footer (bottom)']]} set={setWhich} />
      <div class="three">{SIDES.map((k) => <label class={'stack' + (last === k ? ' last' : '')} key={k}>{NAMES[k]}<input ref={(e) => { boxes.current[k] = e; }} value={row[k]} maxLength={120} onFocus={() => setLast(k)} onInput={(e) => put({ [k]: e.currentTarget.value })} /></label>)}</div>
      <div class="fills" role="group" aria-label={`Add to ${NAMES[last]}`}><span>Type your own words, or add to <strong>{NAMES[last].toLowerCase()}</strong>:</span>{FILLS.map(([k, name]) => <button type="button" class="chip" key={k} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(k)}>{name}</button>)}</div>
      <div class="field">Size<Pick label="Size" value={row.size} options={[[SIZES[0], 'Small'], [SIZES[1], 'Medium'], [SIZES[2], 'Large']]} set={(size) => put({ size })} /></div>
      <div class="pair"><Switch on={row.bold} set={(bold) => put({ bold })}>Bold</Switch><Switch on={row.italic} set={(italic) => put({ italic })}>Italic</Switch></div>
      <Switch on={row.first} set={(first) => put({ first })}>Show the {which} on the first page too</Switch>
      <h3>Both</h3>
      <Switch on={r.swap} set={(swap) => save({ ...r, swap })}>Swap left and right on even pages, like a book</Switch>
      <Switch on={everywhere} set={(on) => s.change({ running: on ? r : undefined })}>Start new arrangements with this header and footer</Switch>
      {score.running && <button class="btn" onClick={() => save(USUAL)}>Go back to just page numbers</button>}
    </Sheet>
  );
}
