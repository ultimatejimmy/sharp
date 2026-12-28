import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, Cable, ClipboardPaste, Copy, FileMusic, Minus, Pause, Play, Plus, Redo2, Settings, Share, Undo2 } from 'lucide-preact';
import { ScoreView } from '../render';
import { staffOf, noteKey, type VoiceId } from '../model';
import { toMidi } from '../export/midi';
import { toMusicXML } from '../export/musicxml';
import { Sheet, Switch, KeySelect, TempoField, TimeSelect, useStore } from './parts';
import { Dock } from './Dock';
import { Keys } from './Keys';
import { SettingsSheet } from './SettingsSheet';
import { download, safeName } from './files';

const MIDI_TEXT = { on: 'Connected', none: 'Plug in keyboard', off: 'Connect keyboard', denied: 'Keyboard blocked', unsupported: 'No keyboard support' };
type Panel = 'measure' | 'share' | 'settings' | null;

export function Editor() {
  const s = useStore(), score = s.score!;
  const [panel, setPanel] = useState<Panel>(null), [printing, setPrinting] = useState(false);
  const { m, bpm } = s.here();

  useEffect(() => {
    const back = () => s.close();
    history.pushState({ score: 1 }, ''); // the tablet's Back button leaves the score, not the app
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
      if (k === ' ') run(() => s.togglePlay());
      else if (k === 'backspace') run(() => s.backspace());
      else if (k === 'delete') run(() => s.erase());
      else if (k === 'escape') { s.finishTake(); s.select(new Set()); }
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

  const print = () => {
    setPanel(null); setPrinting(true); s.halt();
    const done = () => { setPrinting(false); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    const old = document.title; document.title = safeName(score.title);
    setTimeout(() => { window.print(); document.title = old; }, 250);
  };
  const pct = Math.round(s.speed * 100);
  return (
    <div class="editor">
      <header>
        <button class="icon plain" aria-label="All arrangements" onClick={() => history.back()}><ArrowLeft /></button>
        <input class="title" aria-label="Title" value={score.title} onChange={(e) => s.retitle({ title: e.currentTarget.value.trim() || 'Untitled' })} />
        <button class="icon" aria-label="Undo" disabled={!s.canUndo} onClick={() => s.undo()}><Undo2 /></button>
        <button class="icon" aria-label="Redo" disabled={!s.canRedo} onClick={() => s.redo()}><Redo2 /></button>
        <button class="icon" aria-label="Copy" title="Copy the selected notes" onClick={() => s.copy()}><Copy /></button>
        <button class="icon" aria-label="Paste" title="Paste at the marker" onClick={() => s.paste()}><ClipboardPaste /></button>
        <button class="btn play" onClick={() => s.togglePlay()}>{s.playing ? <Pause /> : <Play />}<span>{s.playing ? 'Stop' : 'Play'}</span></button>
        <select class="speed" aria-label="Playback speed" value={pct} onChange={(e) => { s.speed = +e.currentTarget.value / 100; if (s.playing) s.halt(); s.emit(); }}>{[50, 60, 75, 90, 100, 125].map((x) => <option key={x} value={x}>{x}%</option>)}</select>
        <button class="btn" title="Tempo, time signature and key" onClick={() => setPanel('measure')}>Tempo ♩ = {bpm}<span class="soft">measure {m + 1}</span></button>
        <button class={'btn midi ' + s.midi} aria-label={MIDI_TEXT[s.midi]} onClick={() => { if (s.midi === 'on') s.say(`${s.midiName || 'Keyboard'} is connected.`); else { void s.connect().then(() => { if (s.midi === 'denied') s.say('Keyboard access is blocked. Allow MIDI in this site’s settings in Chrome.'); if (s.midi === 'unsupported') s.say('This browser cannot read keyboards. Use Chrome or Edge.'); }); } }}><Cable /><span>{MIDI_TEXT[s.midi]}</span></button>
        <button class="icon" aria-label="Print or export" onClick={() => setPanel('share')}><Share /></button>
        <button class="icon" aria-label="Settings" onClick={() => setPanel('settings')}><Settings /></button>
      </header>
      <Page printing={printing} />
      <div class="zoom"><button class="icon" aria-label="Smaller music" onClick={() => s.change({ zoom: Math.max(0.6, +(s.set.zoom - 0.15).toFixed(2)) })}><Minus /></button><button class="icon" aria-label="Bigger music" onClick={() => s.change({ zoom: Math.min(2.2, +(s.set.zoom + 0.15).toFixed(2)) })}><Plus /></button></div>
      <div class="dock"><Dock openTempo={() => setPanel('measure')} />{s.set.piano && <Keys />}</div>
      {panel === 'settings' && <SettingsSheet onClose={() => setPanel(null)} />}
      {panel === 'measure' && <MeasureSheet m={m} onClose={() => setPanel(null)} />}
      {panel === 'share' && <Sheet title="Print or export" onClose={() => setPanel(null)}>
        <label class="stack">Composer or movie<input value={score.composer} onChange={(e) => s.retitle({ composer: e.currentTarget.value })} /></label>
        <div class="choicebtns">
          <button class="btn" onClick={print}><FileMusic />Print or save as PDF</button>
          <button class="btn" onClick={() => download(safeName(score.title) + '.musicxml', toMusicXML(score), 'application/vnd.recordare.musicxml+xml')}><FileMusic />MusicXML<small>Opens in MuseScore, flat.io and others</small></button>
          <button class="btn" onClick={() => download(safeName(score.title) + '.mid', toMidi(score) as BlobPart, 'audio/midi')}><FileMusic />MIDI<small>For music software and keyboards</small></button>
        </div>
      </Sheet>}
    </div>
  );
}

function MeasureSheet({ m, onClose }: { m: number; onClose: () => void }) {
  const s = useStore(), h = s.here();
  return (
    <Sheet title={`Measure ${m + 1}`} onClose={onClose}>
      <p class="soft">{m === 0 ? 'These apply from the start.' : `Changes here apply from measure ${m + 1} onward.`} Tap the music first to choose a different measure.</p>
      <TempoField value={h.bpm} set={(n) => s.tempo(m, n)} />
      <TimeSelect value={`${h.time.num}/${h.time.den}`} set={(t) => { const [a, b] = t.split('/').map(Number); s.time(m, a, b); }} />
      <KeySelect value={h.fifths} set={(f) => s.key(m, f)} />
      <div class="links">
        <button class="btn" onClick={() => s.measure('insert', m)}>Insert a measure here</button>
        <button class="btn danger" onClick={() => s.measure('delete', m)}>Delete measure {m + 1}</button>
        <button class="btn" onClick={() => s.measure('append', m)}>Add 4 measures at the end</button>
        <button class="btn" onClick={() => { s.selectAll(); onClose(); }}>Select every note</button>
      </div>
      <Switch on={!!s.score!.showAllRests} set={() => s.toggleRests()}>Show rests in voices that aren't playing</Switch>
    </Sheet>
  );
}

function Page({ printing }: { printing: boolean }) {
  const s = useStore(), score = s.score!;
  const scroller = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), view = useRef<ScoreView | undefined>(undefined);
  const [width, setWidth] = useState(0), paintRef = useRef(() => {});
  useLayoutEffect(() => {
    view.current = new ScoreView(host.current!, () => paintRef.current());
    const ro = new ResizeObserver(() => setWidth(host.current!.clientWidth));
    ro.observe(host.current!); setWidth(host.current!.clientWidth);
    return () => { ro.disconnect(); view.current!.destroy(); };
  }, []);

  const zoom = printing ? 1 : s.set.zoom;
  useLayoutEffect(() => { if (width) view.current!.render(score, zoom, s.cursor, printing ? 980 : undefined); }, [score, width, zoom, printing]);

  const lastTop = useRef('');
  const paint = () => {
    if (!view.current || printing) return;
    const play = s.playing && s.playhead !== null;
    const caret = view.current.overlay({ cursor: play ? s.playhead : s.sel.size ? null : s.cursor, staff: play || s.hands ? null : staffOf(s.voice), sel: s.sel, fresh: s.review?.ids, playhead: play });
    if (!caret) return;
    // Follow the music, but only when the line changes.
    const box = scroller.current!, r = caret.getBoundingClientRect(), b = box.getBoundingClientRect();
    const id = String(Math.round(r.top + box.scrollTop));
    if (id !== lastTop.current && (r.top < b.top + 10 || r.bottom > b.bottom - 10)) box.scrollTo({ top: box.scrollTop + r.top - b.top - b.height * 0.25, behavior: 'smooth' });
    lastTop.current = id;
  };
  paintRef.current = paint;
  useLayoutEffect(paint);
  useEffect(() => { s.frames.add(paint); return () => { s.frames.delete(paint); }; });

  const press = useRef<{ x: number; y: number; timer: number; long: boolean; t: number } | null>(null), lastTap = useRef(0);
  const down = (e: PointerEvent) => {
    if (e.button) return;
    const { clientX: x, clientY: y } = e;
    const p = { x, y, long: false, t: performance.now(), timer: window.setTimeout(() => {
      p.long = true;
      const h = view.current!.hit(x, y);
      if (h?.head) { navigator.vibrate?.(15); s.selectTo(h.head.id, h.head.p); }
    }, 480) };
    press.current = p;
  };
  const move = (e: PointerEvent) => { const p = press.current; if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) { clearTimeout(p.timer); press.current = null; } };
  const up = (e: PointerEvent) => {
    const p = press.current; press.current = null;
    if (!p) return; clearTimeout(p.timer);
    if (p.long) return;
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
      s.cursor = score.events.find((x) => x.id === h.head!.id)!.start; s.voice = h.head.v; s.emit(); // Both stays on
    } else {
      s.sel = new Set();
      if (!s.hands && staffOf(s.voice) !== h.staff) s.voice = (h.staff * 2) as VoiceId;
      s.moveCursor(h.tick);
    }
  };
  return (
    <div class={'scroller' + (printing ? ' printing' : '')} ref={scroller}>
      <div class="paper">
        <div class="heading"><h1>{score.title}</h1>{score.composer && <p>{score.composer}</p>}</div>
        <div class="music" ref={host} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { if (press.current) clearTimeout(press.current.timer); press.current = null; }} onContextMenu={(e) => e.preventDefault()} />
      </div>
    </div>
  );
}
