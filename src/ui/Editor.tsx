import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { CopyPlus, Delete, Scissors, ArrowLeft, ClipboardPaste, Copy, FileAudio, FileMusic, PanelsTopLeft, Pause, Printer, Play, Plus, Redo2, Settings, Share, SkipBack, SkipForward, EllipsisVertical, Store, TvMinimalPlay, Undo2, ZoomIn, ZoomOut } from 'lucide-preact';
import { store } from '../store';
import { type Ghost, type Point, ScoreView } from '../render';
import { carryLine, lineNotes, moveLine, moveTag, noteKey, type Tag, onlyPart, partName, partsOf, placedLines, type Score } from '../model';
import { infoOf, mentions, printCss, USUAL } from '../running';
import { toMidi } from '../export/midi';
import { toMusicXML } from '../export/musicxml';
import { BugButton, Sheet, Switch, Typed, useSmall, useStore } from './parts';
import { Dock, Keyboard, Tray } from './Dock';
import { Heading } from './Heading';
import { Instruments } from './Instruments';
import { Keys } from './Keys';
import { RunningSheet } from './Running';
import { SettingsSheet } from './SettingsSheet';
import { PublishSheet } from './Publish';
import { More, SPEEDS } from './More';
import { VideoPanel, videoKeys } from './Video';
import { download, safeName } from './files';

type Panel = 'share' | 'publish' | 'settings' | 'parts' | 'running' | 'more' | null;

export function Editor() {
  const s = useStore(), score = s.score!;
  const [panel, setPanel] = useState<Panel>(null), [printing, setPrinting] = useState(false), [only, setOnly] = useState(-1);

  useLayoutEffect(() => {
    const back = () => s.close();
    if (!history.state?.score) history.pushState({ score: 1 }, ''); // the tablet's Back button leaves the score, not the app
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,select,textarea,dialog')) return;
      const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      const run = (f: () => void) => { e.preventDefault(); f(); };
      if (c) {
        if (k === 'z') run(() => (e.shiftKey ? s.redo() : s.undo()));
        else if (k === 'y') run(() => s.redo());
        else if (k === 'c') run(() => s.copy());
        else if (k === 'x') run(() => s.copy(true));
        else if (k === 'v') run(() => s.paste());
        else if (k === 'a') run(() => s.selectAll());
        return;
      }
      if (videoKeys[k] && s.set.watching && s.score?.video) run(videoKeys[k]);
      else if (k === ' ') run(() => s.togglePlay());
      else if (k === 'backspace') run(() => s.backspace());
      else if (k === 'delete') run(() => (s.holding ? s.backspace() : s.erase()));
      else if (k === 'escape') { s.finishTake(); if (s.sel.size || s.held || s.graceFor || !s.panel) s.select(new Set()); else s.openTab(null); }
      else if (k === 'arrowup') run(() => s.transpose(e.shiftKey ? 12 : 1));
      else if (k === 'arrowdown') run(() => s.transpose(e.shiftKey ? -12 : -1));
      else if (k === 'arrowright') run(() => s.moveCursor(s.cursor + s.dur));
      else if (k === 'arrowleft') run(() => s.moveCursor(s.cursor - s.dur));
      else if (/^[1-7]$/.test(k)) s.setLength({ len: 1920 >> (+k - 1) });
      else if (k === '.') s.setLength({ dot: !s.shown?.dot });
      else if (k === 't') s.setLength({ tup: s.shown?.tup === 3 ? 0 : 3 });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const part = only < partsOf(score).length && partsOf(score).length > 1 ? only : -1;
  const print = () => {
    setPanel(null); setPrinting(true); s.halt();
    const done = () => { setPrinting(false); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    const old = document.title; document.title = safeName(score.title + (part >= 0 ? ` (${partName(score, part)})` : ''));
    setTimeout(() => { window.print(); document.title = old; }, 250);
  };
  const [making, setMaking] = useState(false);
  const pdf = async () => {
    setMaking(true); s.halt();
    try {
      const { toPdf } = await import('../export/pdf'), name = part >= 0 ? partName(score, part) : '';
      download(safeName(score.title + (name && ` (${name})`)) + '.pdf', (await toPdf(name ? onlyPart(score, part) : score, name)) as BlobPart, 'application/pdf');
      setPanel(null); s.say('PDF saved. Look in your downloads.');
    } catch { s.say('Sharp couldn’t make the PDF. You can use Print instead and choose “Save as PDF”.'); }
    setMaking(false);
  };
  const [sound, setSound] = useState<number | null>(null), stopSound = useRef<AbortController | null>(null);
  useEffect(() => () => stopSound.current?.abort(), []);
  const audio = async () => {
    if (stopSound.current) return stopSound.current.abort(); // a second tap stops it
    const stop = stopSound.current = new AbortController(), name = part >= 0 ? partName(score, part) : '', piece = name ? onlyPart(score, part) : score;
    const tell = (x: number) => { if (!stop.signal.aborted) setSound(Math.round(x * 100)); };
    s.halt(); tell(0);
    try {
      const [{ toMp3 }, heard] = await Promise.all([import('../export/mp3'), s.piano.render(piece, (x) => tell(x * 0.7), stop.signal)]);
      if (!heard) s.say('There are no notes to hear yet.');
      else {
        const file = await toMp3(heard, piece, (x) => tell(0.7 + x * 0.3), stop.signal);
        download(safeName(score.title + (name && ` (${name})`)) + '.mp3', file, 'audio/mpeg');
        s.say('Audio saved. Look in your downloads.');
      }
    } catch { if (!stop.signal.aborted) s.say('Sharp couldn’t make the audio. Check your internet, close other apps and try again.'); }
    stopSound.current = null; setSound(null);
  };
  useEffect(() => { const old = document.title; document.title = `${score.title} · Sharp`; return () => { document.title = old; }; }, [score.title]);
  const pct = Math.round(s.speed * 100), small = useSmall();
  return (
    <div class={small ? 'editor small' : 'editor'}>
      <header>
        <button class="icon plain" aria-label="All arrangements" onClick={() => history.back()}><ArrowLeft /></button>
        <Typed class="title" aria-label="Title" value={score.title} save={(x) => s.retitle({ title: x.trim() || 'Untitled' })} />
        {small ? <>
          <button class="icon plain" aria-label="Undo" disabled={!s.canUndo} onClick={() => s.undo()}><Undo2 /></button>
          <button class="icon plain" aria-label={s.playing ? 'Stop' : 'Play'} onClick={() => s.togglePlay()}>{s.playing ? <Pause /> : <Play />}</button>
          <button class="icon plain" aria-label="More" onClick={() => setPanel('more')}><EllipsisVertical /></button>
        </> : <>
        <button class="btn undo" aria-label="Undo" disabled={!s.canUndo} onClick={() => s.undo()}><Undo2 /><span>Undo</span></button>
        <button class="icon" aria-label="Redo" disabled={!s.canRedo} onClick={() => s.redo()}><Redo2 /></button>
        <button class="icon" aria-label="Copy" title="Copy the selected notes" onClick={() => s.copy()}><Copy /></button>
        <button class="icon" aria-label="Paste" title="Paste at the marker" onClick={() => s.paste()}><ClipboardPaste /></button>
        <button class="btn play" onClick={() => s.togglePlay()}>{s.playing ? <Pause /> : <Play />}<span>{s.playing ? 'Stop' : 'Play'}</span></button>
        <select class="speed" aria-label="Playback speed" value={pct} onChange={(e) => s.setSpeed(+e.currentTarget.value / 100)}>{SPEEDS.map((x) => <option key={x} value={x}>Speed {x}%</option>)}</select>
        <button class="icon" aria-label="YouTube video" title="Listen to a YouTube video while you write" aria-pressed={s.set.watching} onClick={() => s.watchVideo(!s.set.watching)}><TvMinimalPlay /></button>
        <Keyboard />
        <button class="icon" aria-label="Print or export" onClick={() => setPanel('share')}><Share /></button>
        <BugButton />
        <button class="icon" aria-label="Settings" onClick={() => setPanel('settings')}><Settings /></button>
        <div class="zoom">
          {s.set.zoom !== 1.15 && <button class="btn" onClick={() => s.setZoom(1.15)}>Normal size</button>}
          <button class="icon" aria-label="Smaller music" title="Smaller music" disabled={s.set.zoom <= 0.6} onClick={() => s.setZoom(s.set.zoom - 0.15)}><ZoomOut /></button>
          <button class="icon" aria-label="Bigger music" title="Bigger music" disabled={s.set.zoom >= 2.2} onClick={() => s.setZoom(s.set.zoom + 0.15)}><ZoomIn /></button>
        </div>
        </>}
      </header>
      <div class="stage">
        <div class="main"><Page printing={printing} only={part} more={() => setPanel('running')} /><Tray /></div>
        {s.set.watching && <VideoPanel />}
      </div>
      {s.queue && <Queue />}
      <div class="dock"><Dock openParts={() => setPanel('parts')} />{s.set.piano && <Keys />}</div>
      {panel === 'settings' && <SettingsSheet onClose={() => setPanel(null)} />}
      {panel === 'running' && <RunningSheet part={part >= 0 ? partName(score, part) : ''} onClose={() => setPanel(null)} />}
      {panel === 'parts' && <Instruments onClose={() => setPanel(null)} />}
      {panel === 'more' && <More onClose={() => setPanel(null)} open={setPanel} />}
      {panel === 'publish' && <PublishSheet onClose={() => setPanel(null)} />}
      {panel === 'share' && <Sheet title="Print or export" onClose={() => setPanel(null)}>
        {partsOf(score).length > 1 && <label class="field">Include<select aria-label="Include" value={part} onChange={(e) => setOnly(+e.currentTarget.value)}><option value={-1}>All instruments</option>{partsOf(score).map((_, i) => <option key={i} value={i}>Only {partName(score, i)}</option>)}</select></label>}
        <button class="btn" onClick={() => setPanel('running')}><PanelsTopLeft />Header and footer…</button>
        <div class="choicebtns">
          <button class="btn main" disabled={making} onClick={pdf}><FileMusic />{making ? 'Making the PDF…' : 'Save as PDF'}</button>
          <button class="btn" onClick={print}><Printer />Print</button>
          <button class="btn" onClick={audio}><FileAudio />{sound === null ? <>Audio (MP3)<small>Plays on almost any device</small></> : <>Making the audio… {sound}%<small>Tap to stop</small></>}</button>
          <button class="btn" onClick={() => download(safeName(score.title) + '.musicxml', toMusicXML(score), 'application/vnd.recordare.musicxml+xml')}><FileMusic />MusicXML<small>For MuseScore, flat.io and others</small></button>
          <button class="btn" onClick={() => download(safeName(score.title) + '.mid', toMidi(score) as BlobPart, 'audio/midi')}><FileMusic />MIDI<small>For music software and keyboards</small></button>
          <button class="btn" onClick={() => setPanel('publish')}><Store />Get ready to publish…<small>Check the page for selling on ArrangeMe</small></button>
        </div>
      </Sheet>}
    </div>
  );
}

/** Where we are in the playlist this score was opened from. */
function Queue() {
  const s = useStore(), q = s.queue!, all = s.inList(q.list), at = all.findIndex((x) => x.id === s.score!.id), prev = s.beside(-1), next = s.beside(1);
  const go = (x: typeof next) => x && s.openFrom(q.list, x, q.auto, s.playing);
  if (at < 0) return null;
  return (
    <div class="queue" role="group" aria-label="Playlist">
      <button class="icon plain" aria-label="Previous in the playlist" title={prev?.title} disabled={!prev} onClick={() => go(prev)}><SkipBack /></button>
      <span><strong>{s.lists.find((l) => l.id === q.list)!.name}</strong> {at + 1} of {all.length}</span>
      <button class="icon plain" aria-label="Next in the playlist" title={next?.title} disabled={!next} onClick={() => go(next)}><SkipForward /></button>
      <Switch on={q.auto} set={(auto) => { s.queue = { ...q, auto }; s.emit(); }}>Autoplay next</Switch>
    </div>
  );
}
/** only: print just this instrument. */
function Page({ printing, only, more }: { printing: boolean; only: number; more: () => void }) {
  const s = useStore(), score = s.score!, single = printing && only >= 0;
  const scroller = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), view = useRef<ScoreView | undefined>(undefined);
  const [width, setWidth] = useState(0), paintRef = useRef(() => {});
  useLayoutEffect(() => {
    view.current = new ScoreView(host.current!, () => paintRef.current());
    const ro = new ResizeObserver(() => setWidth(host.current!.clientWidth));
    ro.observe(host.current!); setWidth(host.current!.clientWidth);
    return () => { ro.disconnect(); view.current!.destroy(); };
  }, []);

  const zoom = printing ? 1 : s.set.zoom;
  // Changing the size keeps the measure in the middle of the screen where it was.
  const drawn = useRef(zoom);
  const middle = () => { const b = scroller.current!.getBoundingClientRect(), y = pinch.current?.y ?? b.top + b.height / 2, h = view.current!.hit(b.left + b.width / 2, y); return h && { m: h.m, top: view.current!.topOf(h.m)!, y }; };
  useLayoutEffect(() => {
    if (!width) return;
    const was = drawn.current !== zoom && !printing ? middle() : null, by = zoom / drawn.current; drawn.current = zoom;
    host.current!.style.transform = '';
    view.current!.render(single ? onlyPart(score, only) : score, zoom, s.cursor, printing ? 1100 : undefined);
    const top = was && view.current!.topOf(was.m);
    if (was && top != null) scroller.current!.scrollTop += top - (was.y - (was.y - was.top) * by);
  }, [score, width, zoom, printing, single, only]);

  // Two fingers, or Ctrl and the wheel (also what a touchpad pinch sends), change the size of the music.
  const pinch = useRef<{ d: number; y: number; r: number } | null>(null);
  useEffect(() => {
    const box = scroller.current!, music = host.current!;
    const gap = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault(); if (press.current) { clearTimeout(press.current.timer); press.current = null; }
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2, r = music.getBoundingClientRect();
      pinch.current = { d: Math.max(20, gap(e)), y, r: 1 };
      music.style.transformOrigin = `${(e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left}px ${y - r.top}px`;
    };
    const move = (e: TouchEvent) => {
      const p = pinch.current; if (!p || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      p.r = Math.min(2.2 / store.set.zoom, Math.max(0.6 / store.set.zoom, gap(e) / p.d));
      music.style.transform = `scale(${p.r})`;
    };
    const end = () => {
      const p = pinch.current; if (!p) return;
      music.style.transform = ''; store.setZoom(store.set.zoom * p.r);
      setTimeout(() => { pinch.current = null; });
    };
    const wheel = (e: WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); store.setZoom(store.set.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 300)); } };
    const on = { passive: false };
    box.addEventListener('touchstart', start, on); box.addEventListener('touchmove', move, on); box.addEventListener('touchend', end); box.addEventListener('touchcancel', end); box.addEventListener('wheel', wheel, on);
    return () => { box.removeEventListener('touchstart', start); box.removeEventListener('touchmove', move); box.removeEventListener('touchend', end); box.removeEventListener('touchcancel', end); box.removeEventListener('wheel', wheel); };
  }, []);

  // The little toolbar sits just above the selected stretch, or under it when there is no room above.
  const bar = useRef<HTMLDivElement>(null);
  const place = () => {
    const el = bar.current, at = view.current?.stretch, box = scroller.current!, music = host.current!; if (!el) return;
    el.hidden = !at || !!drag.current || !!pull.current || s.playing; if (!at || el.hidden) return;
    const above = at.top - el.offsetHeight - 14, seen = box.scrollTop - box.querySelector<HTMLElement>('.paper')!.offsetTop;
    el.style.top = (above > seen + 4 ? above : at.bottom + 14) + 'px';
    el.style.left = music.offsetLeft + Math.max(0, Math.min(music.clientWidth - el.offsetWidth, (at.left + at.right - el.offsetWidth) / 2)) + 'px';
  };
  const lastTop = useRef(''), covered = useRef(0);
  /** Something now lies over the bottom of the music. If it hides the line being worked on, move that line up. */
  const uncover = () => {
    const box = scroller.current, marks = [...host.current?.querySelectorAll('.overlay .caret, .overlay .halo, .overlay .band') ?? []]; if (!box || drag.current || pull.current || s.playing) return;
    const line = marks[0]?.closest('.system'); if (!line || marks.some((x) => x.closest('.system') !== line)) return;
    const r = line.getBoundingClientRect(), b = box.getBoundingClientRect(), by = Math.min(r.bottom - (b.bottom - s.cover - 8), r.top - b.top - 8);
    if (by > 0 && r.top < b.bottom) box.scrollBy({ top: by, behavior: 'smooth' });
  };
  const paint = () => {
    if (!view.current || printing) return;
    const play = s.playing && s.playhead !== null;
    const caret = view.current.overlay({ cursor: play ? s.playhead : s.sel.size || s.holding ? null : s.cursor, staves: play ? null : s.reach, sel: s.sel, fresh: s.review?.ids, playhead: play, held: play ? '' : s.held, ghost: pull.current?.ghost, follow: play ? null : s.follow });
    const heard = !play && s.trail ? host.current?.querySelector('.follow') : null;
    place();
    if (!drag.current && s.cover !== covered.current) {
      if (s.cover > covered.current) setTimeout(uncover, 350); // a second tap must still find its note
      covered.current = s.cover;
    }
    const lead = heard ?? caret; if (!lead) return;
    // Follow the music, but only when the line changes.
    const box = scroller.current!, r = lead.getBoundingClientRect(), b = box.getBoundingClientRect();
    const id = String(Math.round(r.top + box.scrollTop));
    if (id !== lastTop.current && (r.top < b.top + 10 || r.bottom > b.bottom - s.cover - 10)) box.scrollTo({ top: box.scrollTop + r.top - b.top - (b.height - s.cover) * 0.25, behavior: 'smooth' });
    lastTop.current = id;
  };
  paintRef.current = paint;
  useLayoutEffect(paint);
  useEffect(() => { s.frames.add(paint); const off = s.watch.subscribe(() => { if (s.score?.video?.pins) paint(); }); return () => { s.frames.delete(paint); off(); }; });

  // A line (8va, pedal, slur…) being dragged: the whole of it, or one end. The music itself changes when it is let go.
  const pull = useRef<{ id: string; end: 'first' | 'last' | ''; over: string; to: string; home: Point; dx: number; dy: number; x: number; y: number; spots: { id: string; line: number; x: number; staff: number }[]; next: Score | null; ghost: Ghost | null; timer: number } | null>(null);
  const under = (at: Score, id: string) => {
    const l = placedLines(at).find((q) => q.id === id)!, own = ['pedal', 'rit', 'accel'].includes(l.kind);
    return { l, ids: new Set(lineNotes(at, l.kind, l.from.v).filter((q) => q.start >= l.start && q.start < l.end).map((q) => q.id)), staff: own ? placedLines(score).find((q) => q.id === id)!.staff : l.staff };
  };
  const startPull = (e: PointerEvent, id: string, end: 'first' | 'last' | '', x: number, y: number) => {
    const tag = id.includes(':') ? id.split(':') as [Tag, string] : null;
    if (s.playing || (!tag && !placedLines(score).some((l) => l.id === id))) return;
    const ids = tag ? new Set([tag[1]]) : under(score, id).ids, at = view.current!.lineStart(id, end, x, y, ids); if (!at) return;
    try { host.current!.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
    host.current!.classList.add('dragging', 'pulling');
    pull.current = { id, end, over: at.over ?? '', to: '', home: view.current!.point(at.x, at.y)!, dx: at.x - x, dy: at.y - y, x: e.clientX, y: e.clientY, spots: view.current!.notePlaces(), next: null, ghost: null, timer: window.setInterval(() => { if (pull.current && creep(pull.current.y)) carry(); }, 30) };
    carry();
  };
  const carry = () => {
    const d = pull.current, p = d && view.current!.point(d.x + d.dx, d.y + d.dy); if (!d || !p) return;
    if (d.id.includes(':')) { // a dynamic or a direction goes from note to note
      const [kind, from] = d.id.split(':') as [Tag, string], near = d.spots.filter((q) => q.line === p.line && q.staff === p.staff).reduce<typeof d.spots[0] | null>((a, b) => (a && Math.abs(a.x - p.x) <= Math.abs(b.x - p.x) ? a : b), null);
      if (near && near.id !== d.to) { d.to = near.id; d.next = moveTag(score, kind, from, near.id); d.ghost = { ids: new Set([near.id]), staff: near.staff, name: score.events.find((q) => q.id === from)?.[kind] ?? '' }; }
      return paint();
    }
    const l = placedLines(score).find((q) => q.id === d.id)!; let next: Score | null = null;
    if (d.end) {
      const can = new Map(lineNotes(score, l.kind, l.from.v).map((q) => [q.id, q])), first = d.end === 'first', far = l.kind === 'slur' || l.kind === 'gliss' ? 1 : 0;
      const spots = d.spots.filter((q) => { const n = can.get(q.id); return n && (first ? n.start <= l.to.start - far : n.start >= l.from.start + far); });
      // Where the end would rest for each note in this row: just before the note, or just before the next one.
      const row = spots.filter((q) => q.line === p.line), rest = (q: typeof spots[0]) => (q.id === (first ? l.from : l.to).id && d.home.line === p.line ? d.home.x : l.kind === 'slur' ? q.x + (first ? -12 : 12) : first ? q.x - 19 : row.find((n) => n.x > q.x + 3)?.x ?? q.x + 30);
      const to = row.length ? row.reduce((a, b) => (Math.abs(rest(b) - p.x) < Math.abs(rest(a) - p.x) ? b : a)) : first ? spots.find((q) => q.line > p.line) ?? spots.at(-1) : spots.findLast((q) => q.line < p.line) ?? spots[0]; if (!to) return;
      // Of notes that start together, the end takes the one that sounds longest, or keeps its own.
      const t = can.get(to.id)!.start, own = first ? l.from : l.to, same = [...can.values()].filter((q) => q.start === t);
      const id = (same.find((q) => q.id === own.id) ?? same.reduce((a, b) => (first ? (b.v === own.v ? b : a) : b.dur > a.dur ? b : a))).id;
      next = first ? moveLine(score, d.id, id, l.to.id) : moveLine(score, d.id, l.from.id, id);
    } else {
      const loose = ['pedal', 'rit', 'accel'].includes(l.kind), ok = new Set(loose ? lineNotes(score, l.kind, l.from.v).map((q) => q.id) : []);
      const near = d.spots.filter((q) => q.line === p.line && (loose ? ok.has(q.id) : q.staff === p.staff)).reduce<typeof d.spots[0] | null>((a, b) => (a && Math.abs(a.x - p.x) <= Math.abs(b.x - p.x) ? a : b), null);
      next = near && carryLine(score, d.id, d.over, near.id);
    }
    if (next && next !== d.next) { d.next = next; const u = under(next, d.id); d.ghost = { ids: u.ids, staff: u.staff, name: { slur: '', cresc: 'cresc.', dim: 'dim.', pedal: 'Ped.', rit: 'rit.', accel: 'accel.', gliss: 'gliss.' }[u.l.kind as string] ?? u.l.kind }; }
    paint();
  };
  const stopPull = (keep = false) => {
    const d = pull.current; if (!d) return; clearInterval(d.timer); pull.current = null; host.current?.classList.remove('dragging', 'pulling');
    if (keep && d.to) s.dropTag(d.to); else if (keep && d.next) s.dropLine(d.next); else paint();
  };
  /** Held near the top or bottom, the page moves along. */
  const creep = (y: number) => {
    const box = scroller.current!, b = box.getBoundingClientRect(), by = y < b.top + 36 ? -14 : y > b.bottom - 36 ? 14 : 0, was = box.scrollTop;
    if (by) box.scrollTop += by;
    return box.scrollTop !== was;
  };

  const press = useRef<{ x: number; y: number; timer: number; long: boolean; t: number; line: ReturnType<ScoreView['lineAt']> } | null>(null), lastTap = useRef(0);
  const down = (e: PointerEvent) => {
    if (e.button || pinch.current) return;
    const { clientX: x, clientY: y } = e, grip = (e.target as Element).closest('.grip'), hold = s.holding && (e.target as Element).closest('.linehold,.grip.end'), at = view.current!.stretch;
    if (hold) return startPull(e, s.held, hold.matches('.first') ? 'first' : hold.matches('.last') ? 'last' : '', x, y);
    // Pulling the ring at one end keeps the other end where it is.
    if (grip && at) { const g = grip.classList.contains('first'); return startDrag(e, g ? at.b : at.a, [at.a.staff, at.b.staff], new Set()); }
    const line = view.current!.lineAt(x, y), p = { x, y, line, long: false, t: performance.now(), timer: window.setTimeout(() => {
      if (line) return;
      p.long = true;
      const h = view.current!.hit(x, y);
      if (h?.head) { navigator.vibrate?.(15); s.selectTo(h.head.id, h.head.p); }
    }, 480) };
    press.current = p;
  };
  // Drag along the notes to select them, as you would words. A finger moving up or down still scrolls.
  const drag = useRef<{ from: Point; staves: [number, number]; keep: Set<string>; x: number; y: number; timer: number } | null>(null);
  const reach = () => {
    const d = drag.current, to = d && view.current!.point(d.x, d.y); if (!d || !to) return;
    const all = s.set.dragAll, n = view.current!.between(d.from, to, all ? [Math.min(d.staves[0], to.staff), Math.max(d.staves[1], to.staff)] : d.staves);
    for (const k of d.keep) n.add(k);
    if (n.size !== s.sel.size || [...n].some((k) => !s.sel.has(k))) s.select(n);
  };
  const stopDrag = () => { if (drag.current) clearInterval(drag.current.timer); drag.current = null; host.current?.classList.remove('dragging'); };
  useEffect(() => () => { stopDrag(); if (pull.current) clearInterval(pull.current.timer); }, []);
  const move = (e: PointerEvent) => {
    if (pull.current) { if (pinch.current) return stopPull(); pull.current.x = e.clientX; pull.current.y = e.clientY; return carry(); }
    if (drag.current) { if (pinch.current) return stopDrag(); drag.current.x = e.clientX; drag.current.y = e.clientY; return reach(); }
    const p = press.current; if (!p) return;
    const dx = Math.abs(e.clientX - p.x), dy = Math.abs(e.clientY - p.y), touch = e.pointerType === 'touch';
    if (Math.hypot(dx, dy) <= (touch ? 10 : 5)) return;
    clearTimeout(p.timer); press.current = null;
    const from = view.current!.point(p.x, p.y);
    if (p.long || !from || (touch && dy > dx)) return;
    // Slurs and glissandos lie so close to the notes that they must be picked up with a tap first.
    if (p.line && p.line.kind !== 'slur' && p.line.kind !== 'gliss') { s.holdLine(p.line.id); return startPull(e, p.line.id, '', p.x, p.y); }
    startDrag(e, from, [from.staff, from.staff], s.multi || e.shiftKey || e.ctrlKey || e.metaKey ? s.sel : new Set());
  };
  const startDrag = (e: PointerEvent, from: Point, staves: [number, number], keep: Set<string>) => {
    try { host.current!.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
    host.current!.classList.add('dragging');
    drag.current = { from, staves, keep, x: e.clientX, y: e.clientY, timer: window.setInterval(() => {
      if (drag.current && creep(drag.current.y)) reach();
    }, 30) };
    reach();
  };
  const up = (e: PointerEvent) => {
    if (pull.current) return stopPull(true);
    if (drag.current) {
      stopDrag();
      const first = score.events.filter((x) => s.selIds.has(x.id)).reduce<typeof score.events[0] | null>((a, b) => (a && a.start <= b.start ? a : b), null);
      if (first) { s.cursor = first.start; s.voice = first.v; s.hands &&= s.staff.n > 1; s.emit(); }
      return;
    }
    const p = press.current; press.current = null;
    if (!p) return; clearTimeout(p.timer);
    if (p.long) return;
    if (p.line && !e.shiftKey && !s.multi) return s.holdLine(p.line.id);
    const h = view.current!.hit(e.clientX, e.clientY);
    if (!h) return s.select(new Set());
    const double = performance.now() - lastTap.current < 330; lastTap.current = performance.now();
    if (double) return s.selectMeasure(h.m, h.staff);
    if (h.head) {
      const k = noteKey(h.head.id, h.head.p);
      if (e.shiftKey) return s.selectTo(h.head.id, h.head.p);
      if (s.multi || e.ctrlKey || e.metaKey) { const n = new Set(s.sel); if (!n.delete(k)) n.add(k); s.select(n); }
      else s.select(new Set([k]));
      if (!s.sel.size) return;
      s.cursor = score.events.find((x) => x.id === h.head!.id)!.start; s.voice = h.head.v; s.hands &&= s.staff.n > 1; s.emit(); // Both stays on
    } else {
      s.sel = new Set();
      const [a, b] = s.reach;
      if (h.staff < a || h.staff > b) { s.voice = h.staff * 2; s.hands &&= s.staff.n > 1; }
      s.moveCursor(h.tick);
    }
  };
  return (
    <div class={'scroller' + (printing ? ' printing' : '')} ref={scroller}>
      <div class="paper">
        <Heading part={single ? partName(score, only) : ''} more={more} />
        {printing && <style>{printCss(score.running ?? USUAL, infoOf(score, single ? partName(score, only) : ''))}</style>}
        <div class="music" ref={host} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { stopDrag(); stopPull(); if (press.current) clearTimeout(press.current.timer); press.current = null; }} onContextMenu={(e) => e.preventDefault()} />
        {!printing && s.sel.size > 1 && <div class="floatbar" ref={bar} role="toolbar" aria-label="Selected notes" hidden>
          <button aria-label="Delete selected" title="Delete" onClick={() => s.backspace()}><Delete /></button>
          <button aria-label="Cut selected" title="Cut" onClick={() => s.copy(true)}><Scissors /></button>
          <button aria-label="Copy selected" title="Copy" onClick={() => s.copy()}><Copy /></button>
          <button aria-label="Paste here" title="Paste over the selection" onClick={() => s.paste()}><ClipboardPaste /></button>
          <button aria-label="Repeat selected" title="Write these again right after" onClick={() => s.repeat()}><CopyPlus /></button>
        </div>}
        {score.head?.copyright && !(printing && mentions(score.running ?? USUAL, 'copyright')) && <p class="rights">{score.head.copyright}</p>}
        {!printing && <div class="more">{[1, 4].map((n) => <button key={n} class="btn" onClick={() => s.measure('append', 0, n)}><Plus />{n === 1 ? 'Add a measure' : `Add ${n} measures`}</button>)}</div>}
      </div>
    </div>
  );
}
