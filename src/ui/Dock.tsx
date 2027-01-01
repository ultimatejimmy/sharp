import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Cable, Drum, Undo2, ChevronsUpDown, ArrowDown, ArrowUp, Music4, Delete, Ear, Hand, Layers, ListPlus, Mic, Piano, Scissors, SkipForward, X, Split, Square } from 'lucide-preact';
import { ofMeasure, store, type Mode, type Tab } from '../store';
import { fingering, FRETS } from '../tab';
import { layerOf, layout, noteKey, partName, partsOf, staffInfo, staffOf, stringsOf, type Staff, type VoiceId } from '../model';
import { inOrder, pieceOf } from '../drums';
import { keysFor, Menu, Pick, Switch, useSmall, useStore } from './parts';
import { Panel } from './Symbols';

const GLYPH: [number, string, string][] = [[1920, '\uE1D2', 'Whole note'], [960, '\uE1D3', 'Half note'], [480, '\uE1D5', 'Quarter note'], [240, '\uE1D7', 'Eighth note'], [120, '\uE1D9', '16th note'], [60, '\uE1DB', '32nd note'], [30, '\uE1DD', '64th note']];
export const COLORS: [string, string][] = [['#d3382c', 'Red'], ['#d97706', 'Orange'], ['#b8930a', 'Gold'], ['#1f9254', 'Green'], ['#0e8f9e', 'Teal'], ['#2f6fde', 'Blue'], ['#8b4fd6', 'Purple'], ['#d0468f', 'Pink']];

/** "Right hand" is short enough as "Right" when it stands next to its voice number. */
const brief = (x: Staff) => x.label.replace(/^(Right|Left|High|Low)\b.*/, '$1') || 'Voice';
const voiceName = (v: VoiceId, x: Staff) => `${x.label ? x.label + ', voice' : 'Voice'} ${layerOf(v) + 1}`;

/** What floats over the bottom of the music: the open panel, or whatever the moment calls for. The music keeps its height, so the page never jumps. */
export function Tray() {
  const s = useStore(), hold = useRef<HTMLDivElement>(null), since = useRef(0), was = useRef('');
  const [colors, setColors] = useState(false);
  const listening = s.take && s.take.notes.length > 0;
  const [kind, body] = s.recording ? ['recording', <Recording />]
    : listening ? ['listening', <div class="line"><span class="pulse" /><strong>Listening…</strong><span class="soft">Pause when the phrase is done.</span><button class="btn main push" onClick={() => s.finishTake()}>Done</button></div>]
    : s.panel ? ['panel', <Panel tab={s.panel} />]
    : s.playing ? ['', null]
    : s.sel.size ? ['selected', <Selected colors={colors} setColors={setColors} />]
    : s.review ? ['fix', <Review />]
    : s.mode === 'step' ? ['step', <div class="line"><Lengths /><button class="btn gap" aria-label="Leave a gap" title="Leave a gap" onClick={() => s.skip()}><SkipForward /><span>Leave a gap</span></button>{s.chord && <button class="btn main" disabled={!s.chord.length} onClick={() => s.writeChord()}>Write chord</button>}</div>]
    : !s.score!.events.length ? ['start', <Start />] : ['', null];
  if (kind !== was.current) { was.current = kind; since.current = performance.now(); }
  // The page scrolls that much further, and keeps the current line out from under it.
  useLayoutEffect(() => {
    const el = hold.current!, see = () => { const h = el.offsetHeight; if (h === s.cover) return; s.cover = h; el.closest<HTMLElement>('.editor')!.style.setProperty('--cover', h + 'px'); s.emit(); };
    const o = new ResizeObserver(see); o.observe(el);
    return () => { o.disconnect(); s.cover = 0; };
  }, []);
  // The second half of a double tap on a note must not press a button that has only just appeared there.
  const early = (e: MouseEvent) => { if ((e as PointerEvent).pointerType === 'touch' && performance.now() - since.current < 350) { e.preventDefault(); e.stopPropagation(); } };
  return <div class="over"><div class="hold" ref={hold}>{body && <div key={kind} class={'tray ' + kind} onClickCapture={early}>{body}</div>}</div></div>;
}

/** Room for only one row of tools: lying down, and not very wide. */
function useLow() {
  const low = () => innerWidth >= 900 && innerWidth < 1400 && innerWidth > innerHeight;
  const [is, set] = useState(low);
  useEffect(() => { const f = () => set(low()); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  return is;
}

const MODES: [Mode, string, string][] = [['step', 'Note by note', 'Choose a length, then press a key'], ['play', 'Play it in', 'Play a phrase and Sharp writes the rhythm'], ['listen', 'Just play', 'Nothing is written down']];

export function Dock({ openParts }: { openParts: () => void }) {
  const s = useStore(), low = useLow(), many = partsOf(s.score!).length;
  const here = s.staff, own = layout(s.score!).filter((x) => x.pi === here.pi), h = s.here();
  // Pedals are one line of music nearly always, so they get one button; a second voice is still in the Voice menu.
  const voices = own.flatMap((x): [string, preact.ComponentChildren, string][] => (x.label === 'Pedals' ? [[String(x.i * 2 + (s.voice === x.i * 2 + 1 ? 1 : 0)), 'Pedals', 'Pedals']]
    // With three staves there is only room for the voice numbers of the one in use.
    : !low && own.length > 2 && x.i !== here.i ? [[String(x.i * 2), brief(x), voiceName(x.i * 2, x)]]
    : [0, 1].map((l) => [String(x.i * 2 + l), <>{brief(x)} <b>{l + 1}</b></>, voiceName(x.i * 2 + l, x)])));
  if (here.n > 1) voices.push(['both', 'Both', here.label === 'High strings' || !/hand/.test(own[0].label) ? 'Both staves, sorted high and low' : 'Both hands, sorted onto both staves']);
  const hand = s.hands ? 'both' : String(s.voice), setHand = (v: string) => { if (v === 'both') { s.hands = true; s.emit(); } else s.setVoice(+v as VoiceId); };
  const chip = (tab: Tab, name: string, text: string) => <button class="btn fact" aria-label={`${name}: ${text}`} aria-pressed={s.panel === tab} onClick={() => s.openTab(s.panel === tab ? null : tab)}><small>{name}</small><b>{text}</b></button>;
  const click = s.mode === 'play' && s.set.click, tight = low && (innerWidth < 1250 || many > 1 || click), slim = low && innerWidth < 1100 && s.set.piano;
  const Icon = { play: Mic, step: ListPlus, listen: Ear }[s.mode];
  const chordTap = () => { s.build(!s.chord); if (s.chord) s.say(s.kit ? 'Tap the drums that sound together, then Write chord.' : 'Tap the notes of a chord, then Write chord.'); };
  if (useSmall()) return (
    <div class="line tools">
      <Menu label="Which hand" value={hand} set={setHand} options={voices.map(([v, , name]) => [v, name])}><span>{voices.find(([v]) => v === hand)?.[1]}</span></Menu>
      <Menu label="Input" value={s.mode} set={(m: Mode) => s.setMode(m)} options={MODES}
        extra={s.mode === 'play' && <Switch on={s.set.click} set={(v) => s.change({ click: v })}>Metronome</Switch>}><Icon />{!s.set.piano && !click && MODES.find(([k]) => k === s.mode)![1]}</Menu>
      {click && <button class="icon record" aria-label="Record" disabled={s.recording} onClick={() => s.startClick()}><i /></button>}
      <button class="icon push" aria-label="Backspace" onClick={() => s.backspace()}><Delete /></button>
      {s.set.piano && <button class="icon" aria-label="Build chord" aria-pressed={!!s.chord} onClick={chordTap}><Layers /></button>}
      <button class="icon" aria-label={s.kit ? 'On-screen drums' : 'On-screen piano'} aria-pressed={s.set.piano} onClick={() => s.change({ piano: !s.set.piano })}>{s.kit ? <Drum /> : <Piano />}</button>
    </div>
  );
  return (
    <div class="line tools">
      <button class="btn who" title="Instruments: choose, add or change" onClick={openParts}><span>{partName(s.score!, here.pi)}</span>{many > 1 && <span class="soft">{here.pi + 1} of {many}</span>}<ChevronsUpDown /></button>
      {low ? <Menu label="Which hand" value={hand} set={setHand} options={voices.map(([v, , name]) => [v, name])}><span>{voices.find(([v]) => v === hand)?.[1]}</span></Menu>
        : <Pick label="Which hand" value={hand} set={setHand} options={voices} />}
      <Menu label="Input" value={s.mode} set={(m: Mode) => s.setMode(m)} options={MODES}
        extra={s.mode === 'play' && <Switch on={s.set.click} set={(v) => s.change({ click: v })}>Metronome</Switch>}><Icon />{MODES.find(([k]) => k === s.mode)![1]}</Menu>
      {click && <button class="btn record" disabled={s.recording} onClick={() => s.startClick()}><i />Record</button>}
      <span class="facts" role="group" aria-label="Key, time, tempo and measures">
        {chip('key', 'Key', keysFor(h.fifths).find(([k]) => k === h.fifths)![1].split(' / ')[0])}
        {chip('time', 'Time', `${h.time.num}/${h.time.den}`)}
        {chip('tempo', 'Tempo', `♩ = ${h.bpm}`)}
        {chip('measure', 'Measure', `${h.m + 1} of ${s.score!.measures}`)}
      </span>
      <button class={(tight ? 'icon' : 'btn') + ' push'} aria-label="Backspace" title="Delete the last note, or whatever is selected" onClick={() => s.backspace()}><Delete />{!tight && 'Backspace'}</button>
      <button class={slim ? 'icon' : 'btn'} aria-label="Symbols" aria-pressed={!!s.panel && !ofMeasure(s.panel)} title="Articulation, dynamics, slurs, pedal, repeats and more" onClick={() => s.openSymbols()}><Music4 />{!slim && 'Symbols'}</button>
      {s.set.piano && <button class="icon" aria-label="Build chord" title={s.kit ? 'Build chord: tap drums that sound together one at a time' : 'Build chord: tap its notes one at a time'} aria-pressed={!!s.chord} onClick={chordTap}><Layers /></button>}
      <button class="icon" aria-label={s.kit ? 'On-screen drums' : 'On-screen piano'} aria-pressed={s.set.piano} onClick={() => s.change({ piano: !s.set.piano })}>{s.kit ? <Drum /> : <Piano />}</button>
    </div>
  );
}

export function Lengths() {
  const s = useStore(), d = s.shown;
  return (
    <div class="lengths" role="group" aria-label="Note length">
      {GLYPH.map(([v, g, name]) => <button key={v} class="note" aria-label={name} title={name} aria-pressed={d?.len === v} onClick={() => s.setLength({ len: v })}><span>{g}</span></button>)}
      <button class="note" aria-label="Dotted" title="Dotted" aria-pressed={!!d?.dot} onClick={() => s.setLength({ dot: !d?.dot })}><span class="dotted">{'\uE1D5\u2009\uE1E7'}</span></button>
      <button class="note" aria-label="Triplet" title="Triplet" aria-pressed={d?.tup === 3} onClick={() => s.setLength({ tup: d?.tup === 3 ? 0 : 3 })}><em>3</em></button>
      <button class="note" aria-label="Duplet" title="Duplet (two in the time of three)" aria-pressed={d?.tup === 2} onClick={() => s.setLength({ tup: d?.tup === 2 ? 0 : 2 })}><em>2</em></button>
      <button class="note" aria-label="Quintuplet" title="Quintuplet" aria-pressed={d?.tup === 5} onClick={() => s.setLength({ tup: d?.tup === 5 ? 0 : 5 })}><em>5</em></button>
      <button class="note tiebtn" aria-label="Tie" title="Tie to the next note" onClick={() => s.tie()}><svg viewBox="0 0 48 48" width="46" height="46"><g fill="currentColor"><ellipse cx="11" cy="19" rx="5" ry="3.7" transform="rotate(-20 11 19)" /><ellipse cx="37" cy="19" rx="5" ry="3.7" transform="rotate(-20 37 19)" /><path d="M11 27q13 12 26 0q-13 8-26 0z" /></g></svg></button>
    </div>
  );
}

/** How to begin, for as long as the page is empty. */
function Start() {
  const s = useStore();
  return <span class="hint">{s.mode === 'listen' ? 'Try things out. Nothing is written down.' : s.midi !== 'on' && !s.set.piano ? `Connect your keyboard, or open the on-screen ${s.kit ? 'drums' : 'piano'}, then play a phrase.` : s.set.click ? 'Tap Record. You hear one measure of clicks, then play along.' : s.kit ? 'Play a beat at any speed. Go back and play over it to add more drums.' : 'Play a phrase at any speed. It is written at the marker when you pause.'}</span>;
}

function Recording() {
  const s = useStore();
  return <div class="line"><span class="pulse" /><strong>{s.beat < 0 && s.beat > -90 ? `Starting in ${-s.beat}` : s.beat <= -90 ? 'Get ready' : 'Recording'}</strong><button class="btn main push" onClick={() => s.finishTake()}><Square />Done</button></div>;
}

function Review() {
  const s = useStore(), r = s.review!;
  const n = r.played.length, own = layout(r.base).filter((x) => x.pi === staffInfo(r.base, staffOf(r.voice)).pi);
  return (
    <div class="line review">
      <button class="btn undo" title="Take this phrase off the page and play it again" onClick={() => s.undo()}><Undo2 />Undo</button>
      <span class="hint"><strong>{n} {n === 1 ? 'note' : 'notes'} written.</strong> <span class="wide-only">Keep playing, or fix:</span></span>
      <div class="slide">
      {own.length > 1 && <Pick label="Which hand was it" value={r.hands ? 'both' : staffOf(r.voice)} options={[...own.map((x): [number | 'both', string] => [x.i, x.label]), ['both', /hand/.test(own[0].label) ? 'Both hands' : 'Both']]} set={(hand: number | 'both') => s.again({ hand })} />}
      <button class="btn" onClick={() => s.again({ factor: 0.5 })} title="Every note half as long"><Glyph g={'\uE1D5'} />→<Glyph g={'\uE1D7'} />Shorter</button>
      <button class="btn" onClick={() => s.again({ factor: 2 })} title="Every note twice as long"><Glyph g={'\uE1D7'} />→<Glyph g={'\uE1D5'} />Longer</button>
      <span class="titled">It was<Pick label="How many measures was it" value={r.length ? Math.round(r.length / barLen()) : null} options={[[1, '1'], [2, '2'], [4, '4']]} set={(b) => s.again({ bars: b })} />measures</span>
      <Switch on={s.set.triplets} set={(v) => s.again({ set: { triplets: v } })}>Triplets</Switch>
      {!staffInfo(r.base, staffOf(r.voice)).inst.kit && <Switch on={s.set.splitHeld} set={(v) => s.again({ set: { splitHeld: v } })}>Split held notes</Switch>}
      </div>
      <button class="icon plain push" aria-label="Close" title="The phrase is right" onClick={() => s.accept()}><X /></button>
    </div>
  );
}
const barLen = () => { const { time } = store.here(store.review!.at); return (time.num * 1920) / time.den; };
const Glyph = ({ g }: { g: string }) => <span class="glyph">{g}</span>;

function Selected({ colors, setColors }: { colors: boolean; setColors: (b: boolean) => void }) {
  const s = useStore();
  const ev = s.score!.events.find((e) => s.selIds.has(e.id));
  const staffs = new Set(s.score!.events.filter((e) => s.selIds.has(e.id)).map((e) => staffOf(e.v)));
  const all = layout(s.score!), info = staffInfo(s.score!, ev ? staffOf(ev.v) : 0), own = all.filter((x) => x.pi === info.pi);
  const near = own.filter((x) => [...staffs].some((k) => Math.abs(k - x.i) === 1 && all[k].pi === x.pi));
  const single = s.sel.size === 1 ? ev?.notes.find((n) => s.sel.has(noteKey(ev.id, n.p))) : undefined;
  const { kit } = info.inst;
  const strings = info.part.tab && stringsOf(info.part);
  const cur = ev?.notes.find((n) => s.sel.has(`${ev.id}:${n.p}`))?.color;
  return (
    <div class="line wrapline">
      <Lengths />
      <div class="slide">
      <span class="group">
        <button class="btn" title="Halve the whole passage" onClick={() => s.scale(0.5)}>½ length</button>
        <button class="btn" title="Double the whole passage" onClick={() => s.scale(2)}>2× length</button>
      </span>
      <span class="group">
        <button class="icon" aria-label={kit ? 'Next drum up' : 'Up a half step'} title={kit ? 'Next drum up' : 'Up a half step'} onClick={() => s.transpose(1)}><ArrowUp /></button>
        <button class="icon" aria-label={kit ? 'Next drum down' : 'Down a half step'} title={kit ? 'Next drum down' : 'Down a half step'} onClick={() => s.transpose(-1)}><ArrowDown /></button>
        {!kit && <button class="icon" aria-label="Switch between sharp and flat" title="Switch between sharp and flat" onClick={() => s.respell()}>♯♭</button>}
        <button class="icon" aria-label="Color" aria-pressed={colors} onClick={() => setColors(!colors)}><i class="swatch" style={{ background: cur ?? 'currentColor' }} /></button>
      </span>
      <span class="group">
        <button class="icon" aria-label="Cut" onClick={() => s.copy(true)}><Scissors /></button>
      </span>
      <span class="group">
        {[...near].reverse().map((x) => <button key={x.i} class="btn" onClick={() => s.toStaff(x.i)}>{[...staffs].some((k) => k < x.i) ? <ArrowDown /> : <ArrowUp />}To {x.label.toLowerCase()}</button>)}
        {s.sel.size > 1 && own.length > 1 && <button class="btn" title="Low notes to the left hand, high notes to the right" onClick={() => s.splitHands()}><Split />Split hands</button>}
      </span>
      <Switch on={s.set.shift} set={(v) => s.change({ shift: v })}>Move later notes</Switch>
      <Switch on={s.multi} set={(v) => { s.multi = v; s.emit(); }}>Pick several</Switch>
      <label class="titled mv"><Hand />Voice<select aria-label="Move to voice" value={ev ? String(ev.v) : ''} onChange={(e) => s.toVoice(+e.currentTarget.value as VoiceId)}>{partsOf(s.score!).map((_, pi) => { const list = all.filter((x) => x.pi === pi).flatMap((x) => [0, 1].map((l) => <option key={x.i * 2 + l} value={x.i * 2 + l}>{brief(x)} {l + 1}</option>)); return partsOf(s.score!).length > 1 ? <optgroup key={pi} label={partName(s.score!, pi)}>{list}</optgroup> : list; })}</select></label>
      {single && kit && <label class="titled mv"><Drum />Drum<select aria-label="Drum" value={String(pieceOf(kit, single.p).p)} onChange={(e) => s.setDrum(+e.currentTarget.value)}>{inOrder(kit).map((x) => <option key={x.p} value={x.p}>{x.name}</option>)}</select></label>}
      {single && strings && <label class="titled mv">String<select aria-label="String" value={String(fingering(s.score!).get(noteKey(ev!.id, single.p))?.string ?? '')} onChange={(e) => s.setString(noteKey(ev!.id, single.p), +e.currentTarget.value)}>{strings.map((open, k) => (single.p >= open && single.p - open <= FRETS ? <option key={k} value={k}>{k + 1}, fret {single.p - open}</option> : null))}</select></label>}
      </div>
      <button class="btn push" onClick={() => s.select(new Set())}>Done</button>
      {colors && <div class="colors" role="group" aria-label="Note color">
        <button aria-label="No color" aria-pressed={!cur} style={{ background: 'var(--ink)' }} onClick={() => s.color()} />
        {COLORS.map(([c, n]) => <button key={c} aria-label={n} aria-pressed={cur === c} style={{ background: c }} onClick={() => s.color(c)} />)}
      </div>}
    </div>
  );
}

export const MIDI_TEXT = { on: 'Connected', none: 'No keyboard', off: 'Connect keyboard', denied: 'Keyboard blocked', unsupported: 'No keyboard support' };
export const connectKeyboard = () => { const s = store; if (s.midi === 'on') s.say(`${s.midiName || 'Keyboard'} is connected.`); else { void s.connect().then(() => { if (s.midi === 'denied') s.say('Keyboard access is blocked. Allow MIDI in this site’s settings in Chrome.'); if (s.midi === 'unsupported') s.say('This browser cannot read keyboards. Use Chrome or Edge.'); }); } };
/** The keyboard's plug: an icon in the top bar, spelled out while nothing is connected. */
export function Keyboard() {
  const s = useStore(), words = s.midi !== 'on' && s.midi !== 'unsupported';
  return <button class={(words ? 'btn midi ' : 'icon midi ') + s.midi} aria-label={MIDI_TEXT[s.midi]} title={s.midi === 'none' ? 'Plug in your keyboard' : MIDI_TEXT[s.midi]} onClick={connectKeyboard}><Cable />{words && <span>{MIDI_TEXT[s.midi]}</span>}</button>;
}
