import { useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, Music4, Delete, Ear, Hand, ListPlus, Mic, Piano, RotateCcw, Scissors, SkipForward, X, Split, Square } from 'lucide-preact';
import { store, type Mode } from '../store';
import { staffOf, type VoiceId } from '../model';
import { Pick, Switch, useStore } from './parts';
import { Symbols } from './Symbols';

const GLYPH: [number, string, string][] = [[1920, '\uE1D2', 'Whole note'], [960, '\uE1D3', 'Half note'], [480, '\uE1D5', 'Quarter note'], [240, '\uE1D7', 'Eighth note'], [120, '\uE1D9', '16th note'], [60, '\uE1DB', '32nd note'], [30, '\uE1DD', '64th note']];
export const COLORS: [string, string][] = [['#d3382c', 'Red'], ['#d97706', 'Orange'], ['#b8930a', 'Gold'], ['#1f9254', 'Green'], ['#0e8f9e', 'Teal'], ['#2f6fde', 'Blue'], ['#8b4fd6', 'Purple'], ['#d0468f', 'Pink']];

export function Dock({ openTempo }: { openTempo: () => void }) {
  const s = useStore();
  const [colors, setColors] = useState(false);
  const listening = s.take && s.take.notes.length > 0;
  return (
    <>
      <div class="context">
        {s.recording ? <Recording /> : listening ? <div class="line"><span class="pulse" /><strong>Listening…</strong><span class="soft">Pause when the phrase is done.</span><button class="btn main push" onClick={() => s.finishTake()}>Done</button></div>
          : s.symbols ? <Symbols openTempo={openTempo} />
          : s.sel.size ? <Selected colors={colors} setColors={setColors} />
          : s.review ? <Review />
          : <Idle />}
      </div>
      <div class="line tools">
        <Pick label="Which hand" value={s.hands ? 'both' : String(s.voice)} set={(v) => { if (v === 'both') { s.hands = true; s.emit(); } else s.setVoice(+v as VoiceId); }}
          options={[['0', <>Right <b>1</b></>, 'Right hand, voice 1'], ['1', <>Right <b>2</b></>, 'Right hand, voice 2'], ['2', <>Left <b>1</b></>, 'Left hand, voice 1'], ['3', <>Left <b>2</b></>, 'Left hand, voice 2'], ['both', 'Both', 'Both hands, sorted onto both staves']]} />
        <Pick label="Input" value={s.mode} set={(m: Mode) => s.setMode(m)}
          options={[['play', <><Mic />Play it in</>, 'Play a phrase and Sharp writes the rhythm'], ['step', <><ListPlus />Note by note</>, 'Choose a length, then press a key'], ['listen', <><Ear />Just play</>, 'Play without writing anything']]} />
        <button class="btn push" title="Delete the last note, or whatever is selected" onClick={() => s.backspace()}><Delete />Backspace</button>
        <button class="btn" aria-pressed={s.symbols} title="Articulation, dynamics, slurs, pedal, repeats and more" onClick={() => { s.symbols = !s.symbols; s.graceFor = null; s.emit(); }}>{s.symbols ? <X /> : <Music4 />}Symbols</button>
        <button class="icon" aria-label="On-screen piano" aria-pressed={s.set.piano} onClick={() => s.change({ piano: !s.set.piano })}><Piano /></button>
      </div>
    </>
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

function Idle() {
  const s = useStore();
  const kb = s.midi === 'on' || s.set.piano;
  if (s.mode === 'step') return <div class="line"><Lengths /><button class="btn" onClick={() => s.skip()}><SkipForward />Leave a gap</button></div>;
  return (
    <div class="line">
      {s.mode === 'listen' ? <span class="hint">Try things out. Nothing is written down.</span>
        : <span class="hint">{!kb ? 'Connect your keyboard, or open the on-screen piano, then play a phrase.' : s.set.click ? 'Tap Record. You get one measure of clicks, then play.' : 'Play a phrase at any speed. It is written at the marker when you pause.'}</span>}
      <span class="push titled">
        {s.mode === 'play' && <Switch on={s.set.click} set={(v) => s.change({ click: v })}>Click</Switch>}
        {s.mode === 'play' && s.set.click && <button class="btn record" onClick={() => s.startClick()}><i />Record</button>}
      </span>
    </div>
  );
}

function Recording() {
  const s = useStore();
  return <div class="line"><span class="pulse" /><strong>{s.beat < 0 && s.beat > -90 ? `Starting in ${-s.beat}` : s.beat <= -90 ? 'Get ready' : 'Recording'}</strong><button class="btn main push" onClick={() => s.finishTake()}><Square />Done</button></div>;
}

function Review() {
  const s = useStore(), r = s.review!;
  const n = r.guess.slots.length;
  return (
    <div class="line review">
      <span class="hint"><strong>{n} {n === 1 ? 'note' : 'notes'} written.</strong> Keep playing, or fix:</span>
      <Pick label="Which hand was it" value={r.hands ? 'both' : staffOf(r.voice) ? 'left' : 'right'} options={[['right', 'Right hand'], ['left', 'Left hand'], ['both', 'Both hands']]} set={(hand: 'right' | 'left' | 'both') => s.again({ hand })} />
      <button class="btn" onClick={() => s.again({ factor: 0.5 })} title="Every note half as long"><Glyph g={'\uE1D5'} />→<Glyph g={'\uE1D7'} />Shorter</button>
      <button class="btn" onClick={() => s.again({ factor: 2 })} title="Every note twice as long"><Glyph g={'\uE1D7'} />→<Glyph g={'\uE1D5'} />Longer</button>
      <span class="titled">It was<Pick label="How many measures was it" value={r.length ? Math.round(r.length / barLen()) : null} options={[[1, '1'], [2, '2'], [4, '4']]} set={(b) => s.again({ bars: b })} />measures</span>
      <Switch on={s.set.triplets} set={(v) => s.again({ set: { triplets: v } })}>Triplets</Switch>
      <Switch on={s.set.splitHeld} set={(v) => s.again({ set: { splitHeld: v } })}>Split held notes</Switch>
      <button class="btn push" onClick={() => s.retry()}><RotateCcw />Redo it</button>
    </div>
  );
}
const barLen = () => { const { time } = store.here(store.review!.at); return (time.num * 1920) / time.den; };
const Glyph = ({ g }: { g: string }) => <span class="glyph">{g}</span>;

function Selected({ colors, setColors }: { colors: boolean; setColors: (b: boolean) => void }) {
  const s = useStore();
  const ev = s.score!.events.find((e) => s.selIds.has(e.id));
  const staffs = new Set(s.score!.events.filter((e) => s.selIds.has(e.id)).map((e) => staffOf(e.v)));
  const cur = ev?.notes.find((n) => s.sel.has(`${ev.id}:${n.p}`))?.color;
  return (
    <div class="line wrapline">
      <Lengths />
      <span class="group">
        <button class="btn" title="Halve the whole passage" onClick={() => s.scale(0.5)}>½ length</button>
        <button class="btn" title="Double the whole passage" onClick={() => s.scale(2)}>2× length</button>
      </span>
      <span class="group">
        <button class="icon" aria-label="Up a half step" onClick={() => s.transpose(1)}><ArrowUp /></button>
        <button class="icon" aria-label="Down a half step" onClick={() => s.transpose(-1)}><ArrowDown /></button>
        <button class="icon" aria-label="Switch between sharp and flat" title="Switch between sharp and flat" onClick={() => s.respell()}>♯♭</button>
        <button class="icon" aria-label="Color" aria-pressed={colors} onClick={() => setColors(!colors)}><i class="swatch" style={{ background: cur ?? 'currentColor' }} /></button>
      </span>
      <span class="group">
        <button class="icon" aria-label="Cut" onClick={() => s.copy(true)}><Scissors /></button>
      </span>
      <span class="group">
        {staffs.has(0) && <button class="btn" onClick={() => s.toStaff(1)}><ArrowDown />To left hand</button>}
        {staffs.has(1) && <button class="btn" onClick={() => s.toStaff(0)}><ArrowUp />To right hand</button>}
        {s.sel.size > 1 && <button class="btn" title="Low notes to the left hand, high notes to the right" onClick={() => s.splitHands()}><Split />Split hands</button>}
      </span>
      <Switch on={s.set.shift} set={(v) => s.change({ shift: v })}>Move later notes</Switch>
      <Switch on={s.multi} set={(v) => { s.multi = v; s.emit(); }}>Pick several</Switch>
      <label class="titled mv"><Hand />Voice<select aria-label="Move to voice" value={ev ? String(ev.v) : ''} onChange={(e) => s.toVoice(+e.currentTarget.value as VoiceId)}><option value="0">Right 1</option><option value="1">Right 2</option><option value="2">Left 1</option><option value="3">Left 2</option></select></label>
      <button class="btn push" onClick={() => s.select(new Set())}>Done</button>
      {colors && <div class="colors" role="group" aria-label="Note color">
        <button aria-label="No color" aria-pressed={!cur} style={{ background: 'var(--ink)' }} onClick={() => s.color()} />
        {COLORS.map(([c, n]) => <button key={c} aria-label={n} aria-pressed={cur === c} style={{ background: c }} onClick={() => s.color(c)} />)}
      </div>}
    </div>
  );
}
