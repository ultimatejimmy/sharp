import { useEffect, useRef, useState } from 'preact/hooks';
import { pieceOf, type Kit } from '../drums';
import { ChevronLeft, ChevronRight, Guitar, Piano } from 'lucide-preact';
import { stringsOf } from '../model';
import { store } from '../store';
import { useStore } from './parts';

let told = false;
/** Fewer notes than fingers is the screen's or the system's doing, and looks like a fault here. So say which it is, once. */
const tell = (text: string) => { if (!told) { told = true; store.say(text); } };
const BLACK = new Set([1, 3, 6, 8, 10]);
/** Keys or frets under the fingers. Each finger holds one note, and sliding moves to the next. */
function useFingers(slide = true) {
  const held = useRef(new Map<number, { p: number; str?: number }>());
  useEffect(() => () => { for (const x of held.current.values()) store.noteOff(x.p, performance.now()); }, []);
  const at = (e: PointerEvent) => { const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-p]') as HTMLElement | null; return el ? { p: +el.dataset.p!, ...(el.dataset.s ? { str: +el.dataset.s } : {}) } : null; };
  const set = (id: number, n: { p: number; str?: number } | null, t: number) => {
    const old = held.current.get(id);
    if (old?.p === n?.p && old?.str === n?.str) return;
    if (old) { held.current.delete(id); store.noteOff(old.p, t); }
    if (n) { held.current.set(id, n); store.piano.start(); store.noteOn(n.p, 84, t, n.str); }
  };
  const up = (e: PointerEvent) => set(e.pointerId, null, e.timeStamp);
  return {
    onPointerDown: (e: PointerEvent) => { e.preventDefault(); if (store.chord && !store.graceFor) { const n = at(e); if (n) store.gather(n.p, n.str); return; } (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); set(e.pointerId, at(e), e.timeStamp);
      if (e.pointerType === 'touch' && held.current.size === 2 && navigator.maxTouchPoints === 2) tell('This screen can only feel two fingers at a time. For bigger chords, tap Build chord, next to the piano button.');
    },
    onPointerMove: (e: PointerEvent) => { if (slide && held.current.has(e.pointerId)) { const n = at(e); if (n) set(e.pointerId, n, e.timeStamp); } },
    onPointerUp: up, onPointerLeave: up,
    onPointerCancel: (e: PointerEvent) => { if (held.current.size > 1) tell('Your device took over that touch. Turn off its three-finger gestures, or tap Build chord, next to the piano button.'); up(e); },
    onContextMenu: (e: Event) => e.preventDefault(), // a long hold is a long note
  };
}

export function Keys() {
  const s = useStore(), strings = stringsOf(s.staff.part);
  useEffect(() => () => { if (store.chord) store.build(false); }, []);
  const turn = strings && <button class="btn turn" onClick={() => s.change({ frets: !s.set.frets })}>{s.set.frets ? <Piano /> : <Guitar />}{s.set.frets ? 'Keys' : 'Frets'}</button>;
  if (s.kit) return <Pads key={s.staff.inst.id} kit={s.kit} />;
  return strings && s.set.frets ? <Frets strings={strings} turn={turn} /> : <Board turn={turn} />;
}

function Board({ turn }: { turn: preact.ComponentChildren }) {
  const s = useStore(), box = useRef<HTMLDivElement>(null), fingers = useFingers(), { inst, clef, n, k } = s.staff;
  const [octaves, setOctaves] = useState(3), [low, setLow] = useState(48);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setOctaves(Math.max(1, Math.min(5, Math.round(e.contentRect.width / 340)))));
    ro.observe(box.current!); return () => ro.disconnect();
  }, []);
  // Start where this instrument lives.
  useEffect(() => { setLow(inst.id === 'piano' || (n > 1 && clef !== 'bass') ? 48 : n > 1 ? 36 : Math.max(24, Math.round((inst.range[0] + inst.range[1]) / 24 - octaves / 2) * 12)); }, [inst.id, inst.id === 'piano' ? 0 : k]);
  const start = Math.min(low, 108 - octaves * 12), notes = Array.from({ length: octaves * 12 + 1 }, (_, i) => start + i);
  const whites = notes.filter((p) => !BLACK.has(p % 12)), w = 100 / whites.length;
  return (
    <div class="keys">
      {turn}
      <button class="icon" aria-label="Lower notes" onClick={() => setLow(Math.max(24, start - 12))}><ChevronLeft /></button>
      <div class="board" ref={box} {...fingers}>
        {whites.map((p, i) => <div key={p} data-p={p} class={'white' + (s.down.has(p) ? ' on' : '')} style={{ left: i * w + '%', width: w + '%' }}>{p % 12 === 0 && <span>C{p / 12 - 1}</span>}</div>)}
        {notes.filter((p) => BLACK.has(p % 12)).map((p) => <div key={p} data-p={p} class={'black' + (s.down.has(p) ? ' on' : '')} style={{ left: (whites.indexOf(p - 1) + 1) * w - w * 0.31 + '%', width: w * 0.62 + '%' }} />)}
      </div>
      <button class="icon" aria-label="Higher notes" onClick={() => setLow(Math.min(108 - octaves * 12, start + 12))}><ChevronRight /></button>
    </div>
  );
}

/** One pad for each drum, a page at a time. A keyboard's key for it is written on the pad. */
function Pads({ kit }: { kit: Kit }) {
  const s = useStore(), fingers = useFingers(false), all = kit.pads, [page, setPage] = useState(0);
  const pages = Math.ceil(all.length / 16), shown = all.slice(page * 16, page * 16 + 16), set = s.staff.inst.id === 'drums';
  const key = (p: number) => { const k = set ? (p >= 36 && p < 60 ? p + 24 : 0) : kit.ten ? p : 0; return s.midi === 'on' && k ? NAMES[k % 12] + (Math.floor(k / 12) - 1) : ''; };
  return (
    <div class="keys">
      {pages > 1 && <button class="icon" aria-label="Previous drums" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft /></button>}
      <div class="pads" style={{ '--n': Math.min(8, shown.length) }} {...fingers}>
        {shown.map((p) => <div key={p} data-p={p} class={s.down.has(p) ? 'on' : ''}><b>{pieceOf(kit, p).name}</b>{key(p) && <span>{key(p)}</span>}</div>)}
      </div>
      {pages > 1 && <button class="icon" aria-label="More drums" disabled={page === pages - 1} onClick={() => setPage(page + 1)}><ChevronRight /></button>}
    </div>
  );
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
/** The neck as the player sees it in tab: the thinnest string on top. */
function Frets({ strings, turn }: { strings: number[]; turn: preact.ComponentChildren }) {
  const s = useStore(), box = useRef<HTMLDivElement>(null), fingers = useFingers();
  const [count, setCount] = useState(12);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setCount(Math.max(5, Math.min(22, Math.floor(e.contentRect.width / 54) - 1))));
    ro.observe(box.current!); return () => ro.disconnect();
  }, []);
  const cells = Array.from({ length: count + 1 }, (_, f) => f), mid = Math.floor(strings.length / 2) - 1;
  return (
    <div class="keys">
      {turn}
      <div class="frets" ref={box} style={{ gridTemplateColumns: `repeat(${count + 1}, 1fr)` }} {...fingers}>
        {strings.map((open, k) => cells.map((f) => (
          <div key={k + '/' + f} data-p={open + f} data-s={k} style={{ '--th': 1 + k * 0.45 + 'px' }}
            class={[f ? '' : 'nut', s.down.has(open + f) ? 'on' : '', k === mid && [3, 5, 7, 9, 12, 15, 17, 19].includes(f) ? 'dot' : ''].join(' ')}>{!f && <span>{NAMES[open % 12]}</span>}</div>)))}
        {cells.map((f) => <div key={'n' + f} class="num">{f || 'open'}</div>)}
      </div>
    </div>
  );
}
