import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, ChevronRight, GripVertical, Play, Plus, Trash2, X } from 'lucide-preact';
import type { Score } from '../model';
import { finds, minutes, moved, type Playlist, seconds, sorted } from '../library';
import { about, SearchBox } from './Library';
import { NameBox } from './ScoreSheet';
import { Sheet, Switch, useStore } from './parts';

const size = (all: Score[]) => [`${all.length} score${all.length === 1 ? '' : 's'}`, all.some((x) => x.events.length) && `about ${minutes(all.reduce((a, x) => a + seconds(x), 0))}`].filter(Boolean).join(' · ');

export function Playlists() {
  const s = useStore(), list = s.lists.find((l) => l.id === s.shelf.list);
  const go = (id: string) => { history.pushState({ list: 1 }, ''); s.shelf = { ...s.shelf, tab: 'lists', list: id }; s.emit(); window.scrollTo(0, 0); };
  if (list) return <One key={list.id} list={list} />;
  return (
    <>
      <p class="soft lead">Put scores in order for practice or a concert, and play them one after another.</p>
      <NameBox label="Name of the new playlist" hint="New playlist" button="Create" max={80} add={(name) => go(s.addList(name))} />
      {s.lists.length > 0 && <ul class="card scores">{s.lists.map((l) => <li key={l.id}><button class="open" onClick={() => go(l.id)}><strong>{l.name}</strong><span>{size(s.inList(l.id))}</span></button><ChevronRight class="soft" /></li>)}</ul>}
    </>
  );
}

function One({ list }: { list: Playlist }) {
  const s = useStore(), all = s.inList(list.id), first = all.find((x) => x.events.length), [adding, setAdding] = useState(false), [doomed, setDoomed] = useState(false);
  const order = (next: Score[]) => s.editList(list.id, { scores: next.map((x) => x.id) });
  // Dragging by the handle: rows slide aside, and the new order is kept when it is let go.
  const ol = useRef<HTMLOListElement>(null), [drag, setDrag] = useState<{ from: number; to: number; dy: number; h: number } | null>(null), stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);
  const grab = (i: number, e: PointerEvent) => {
    if (e.button) return;
    stop.current(); e.preventDefault(); (e.currentTarget as HTMLElement).focus();
    const rows = [...ol.current!.children].map((r) => { const b = r.getBoundingClientRect(); return { mid: b.top + scrollY + b.height / 2, h: b.height }; }), y0 = e.clientY + scrollY;
    let y = e.clientY, now = { from: i, to: i, dy: 0, h: rows[i].h }, raf = 0;
    const tick = () => {
      if (y < 70) scrollBy(0, -9); else if (y > innerHeight - 70 && rows[rows.length - 1].mid + 60 > scrollY + innerHeight) scrollBy(0, 9);
      const dy = y + scrollY - y0, mid = rows[i].mid + dy;
      now = { ...now, dy, to: rows.filter((r, j) => j !== i && r.mid < mid).length }; setDrag(now); raf = requestAnimationFrame(tick);
    };
    const move = (q: PointerEvent) => { if (q.pointerId === e.pointerId) y = q.clientY; };
    const end = (q: PointerEvent) => { if (q.pointerId !== e.pointerId) return; stop.current(); if (q.type === 'pointerup' && now.to !== i) order(moved(all, i, now.to)); };
    stop.current = () => { cancelAnimationFrame(raf); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); setDrag(null); stop.current = () => {}; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    raf = requestAnimationFrame(tick);
  };
  const slide = (i: number) => (!drag ? undefined : i === drag.from ? { transform: `translateY(${drag.dy}px)`, zIndex: 2 } : { transform: `translateY(${i > drag.from && i <= drag.to ? -drag.h : i < drag.from && i >= drag.to ? drag.h : 0}px)`, transition: 'transform .15s' });
  return (
    <>
      <div class="listhead"><button class="icon plain" aria-label="All playlists" onClick={() => history.back()}><ArrowLeft /></button>
        <input class="title" aria-label="Name of the playlist" maxLength={80} value={list.name} onChange={(e) => s.editList(list.id, { name: e.currentTarget.value })} /></div>
      <p class="soft lead">{size(all)}</p>
      <div class="links"><button class="btn main" disabled={!first} onClick={() => s.openFrom(list.id, first!, true)}><Play />Play all</button><button class="btn" onClick={() => setAdding(true)}><Plus />Add scores</button></div>
      {all.length ? <ol class="card scores order" ref={ol}>{all.map((x, i) => <li key={x.id} style={slide(i)} class={drag?.from === i ? 'held' : ''}>
        <button class="handle" aria-label={`Move ${x.title}, now number ${i + 1}. Drag, or use the up and down arrow keys`} onPointerDown={(e) => grab(i, e)} onKeyDown={(e) => { const to = i + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0); if (to !== i) { e.preventDefault(); if (to >= 0 && to < all.length) order(moved(all, i, to)); } }}><GripVertical />{i + 1}</button>
        <button class="open" onClick={() => s.openFrom(list.id, x, false)}><strong>{x.title}</strong><span>{about(x)}</span></button>
        <button class="icon plain" aria-label={`Take ${x.title} out of this playlist`} onClick={() => order(all.filter((q) => q !== x))}><X /></button></li>)}</ol>
        : <div class="card none"><p>Nothing in this playlist yet.</p></div>}
      <button class="btn danger" onClick={() => setDoomed(true)}><Trash2 />Delete this playlist</button>
      {adding && <Add list={list} onClose={() => setAdding(false)} />}
      {doomed && <Sheet title={`Delete “${list.name}”?`} onClose={() => setDoomed(false)} actions={<><button class="btn" onClick={() => setDoomed(false)}>Keep it</button><button class="btn danger" onClick={() => { s.dropList(list.id); history.back(); }}>Delete</button></>}><p>Only the playlist goes away. The scores in it stay.</p></Sheet>}
    </>
  );
}

function Add({ list, onClose }: { list: Playlist; onClose: () => void }) {
  const s = useStore(), [find, setFind] = useState(''), found = sorted(s.scores.filter((x) => finds(x, find)), { by: 'title', flip: false });
  return (
    <Sheet title={`Add to ${list.name}`} onClose={onClose} actions={<button class="btn main" onClick={(e) => e.currentTarget.closest('dialog')!.close()}>Done</button>}>
      <SearchBox value={find} set={setFind} />
      <div class="pickscores">{found.map((x) => { const on = list.scores.includes(x.id); return <Switch key={x.id} on={on} set={() => s.editList(list.id, { scores: on ? list.scores.filter((q) => q !== x.id) : [...list.scores, x.id] })}><span><strong>{x.title}</strong><span class="soft">{about(x)}</span></span></Switch>; })}
        {!found.length && <p class="soft">No scores match “{find}”.</p>}</div>
    </Sheet>
  );
}
