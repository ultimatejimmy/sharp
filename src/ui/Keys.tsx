import { useEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight } from 'lucide-preact';
import { store } from '../store';
import { useStore } from './parts';

const BLACK = new Set([1, 3, 6, 8, 10]);
export function Keys() {
  const s = useStore(), box = useRef<HTMLDivElement>(null);
  const [octaves, setOctaves] = useState(3), [low, setLow] = useState(48);
  const held = useRef(new Map<number, number>());
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setOctaves(Math.max(1, Math.min(5, Math.round(e.contentRect.width / 340)))));
    ro.observe(box.current!); return () => { ro.disconnect(); for (const p of held.current.values()) store.noteOff(p, performance.now()); };
  }, []);
  const start = Math.min(low, 108 - octaves * 12), notes = Array.from({ length: octaves * 12 + 1 }, (_, i) => start + i);
  const whites = notes.filter((p) => !BLACK.has(p % 12)), w = 100 / whites.length;
  const at = (e: PointerEvent) => { const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-p]'); return el ? +(el as HTMLElement).dataset.p! : null; };
  const set = (id: number, p: number | null, t: number) => {
    const old = held.current.get(id);
    if (old === p) return;
    if (old !== undefined) { held.current.delete(id); store.noteOff(old, t); }
    if (p !== null) { held.current.set(id, p); store.piano.start(); store.noteOn(p, 84, t); }
  };
  return (
    <div class="keys">
      <button class="icon" aria-label="Lower notes" onClick={() => setLow(Math.max(24, start - 12))}><ChevronLeft /></button>
      <div class="board" ref={box}
        onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); set(e.pointerId, at(e), e.timeStamp); }}
        onPointerMove={(e) => { if (held.current.has(e.pointerId)) { const p = at(e); if (p !== null) set(e.pointerId, p, e.timeStamp); } }}
        onPointerUp={(e) => set(e.pointerId, null, e.timeStamp)} onPointerCancel={(e) => set(e.pointerId, null, e.timeStamp)} onPointerLeave={(e) => set(e.pointerId, null, e.timeStamp)}>
        {whites.map((p, i) => <div key={p} data-p={p} class={'white' + (s.down.has(p) ? ' on' : '')} style={{ left: i * w + '%', width: w + '%' }}>{p % 12 === 0 && <span>C{p / 12 - 1}</span>}</div>)}
        {notes.filter((p) => BLACK.has(p % 12)).map((p) => <div key={p} data-p={p} class={'black' + (s.down.has(p) ? ' on' : '')} style={{ left: (whites.indexOf(p - 1) + 1) * w - w * 0.31 + '%', width: w * 0.62 + '%' }} />)}
      </div>
      <button class="icon" aria-label="Higher notes" onClick={() => setLow(Math.min(108 - octaves * 12, start + 12))}><ChevronRight /></button>
    </div>
  );
}
