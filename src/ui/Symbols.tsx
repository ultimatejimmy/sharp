import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, X } from 'lucide-preact';
import { showChord } from '../chords';
import { VERSES } from '../lyrics';
import { DYNS, PPQ, WORDS, beatLen, sections, partName, partsOf, staffInfo, type Dyn, type LineKind, type Mark, type SignKind } from '../model';
import { DYN_GLYPH } from '../render';
import { ofMeasure, type Tab } from '../store';
import { keysFor, Pick, Switch, TempoField, timesFor, useStore } from './parts';

const MARK: [Mark, string, string][] = [
  ['staccato', '\uE4A2', 'Staccato'], ['staccatissimo', '\uE4A6', 'Staccatissimo'], ['tenuto', '\uE4A4', 'Tenuto'], ['portato', '\uE4B2', 'Portato'], ['accent', '\uE4A0', 'Accent'], ['marcato', '\uE4AC', 'Marcato'], ['fermata', '\uE4C0', 'Fermata'],
  ['trill', '\uE566', 'Trill'], ['mordent', '\uE56C', 'Mordent'], ['lowerMordent', '\uE56D', 'Lower mordent'], ['turn', '\uE567', 'Turn'],
];
const Arc = () => <svg width="42" height="24" viewBox="0 0 42 24"><path d="M3 18Q21-4 39 18Q21 0 3 18z" fill="currentColor" stroke="currentColor" /></svg>;
const Pin = ({ d }: { d: string }) => <svg width="42" height="24" viewBox="0 0 42 24"><path d={d} fill="none" stroke="currentColor" stroke-width="1.8" /></svg>;
const SIGN: [SignKind, ComponentChildren, string, boolean?, number?][] = [
  ['repeatStart', '\uE040', 'Repeat start', true], ['repeatEnd', '\uE041', 'Repeat end', true],
  ['ending', '1.', '1st ending', false, 1], ['ending', '2.', '2nd ending', false, 2], ['ending', '3.', '3rd ending', false, 3],
  ['double', '\uE031', 'Double bar', true], ['final', '\uE032', 'Final bar', true],
  ['segno', '\uE047', 'Segno', true], ['coda', '\uE048', 'Coda', true], ['toCoda', 'To Coda', 'To Coda'], ['fine', 'Fine', 'Fine'],
  ['dc', 'D.C.', 'Da capo'], ['dcFine', 'D.C.', 'al Fine'], ['dcCoda', 'D.C.', 'al Coda'], ['ds', 'D.S.', 'Dal segno'], ['dsFine', 'D.S.', 'al Fine'], ['dsCoda', 'D.S.', 'al Coda'],
];

/** The bar lines, which the music font has no signs for: thin and thick lines, and dots. */
const BARS: Record<string, [number, number][]> = { '\uE040': [[2, 4], [9, 1.5], [15, 0]], '\uE041': [[3, 0], [8, 1.5], [12, 4]], '\uE031': [[6, 1.5], [11, 1.5]], '\uE032': [[5, 1.5], [10, 4]] };
const Bars = ({ of }: { of: string }) => (
  <svg viewBox="0 0 18 28" width="20" height="30" fill="currentColor">{BARS[of].map(([x, w]) => (w ? <rect key={x} x={x} y="1" width={w} height="26" /> : <g key={x}><circle cx={x} cy="10.5" r="1.8" /><circle cx={x} cy="17.5" r="1.8" /></g>))}</svg>
);

const Sym = ({ on, go, name, music, children, label }: { on?: boolean; go: () => void; name: string; music?: boolean; children: ComponentChildren; label?: string }) => (
  <button class="sym" aria-label={label ?? name} title={label ?? name} aria-pressed={!!on} onClick={go}><b class={music ? 'm' + (children === '\uE050' ? ' gclef' : children === '\uE047' || children === '\uE048' ? ' low' : ' big') : ''}>{typeof children === 'string' && children in BARS ? <Bars of={children} /> : children}</b><small>{name}</small></button>
);

/** Which beat a chord symbol goes on, like 3 or 2½. */
const beatName = (s: ReturnType<typeof useStore>) => { const h = s.here(s.chordSpot), b = (s.chordSpot - h.start) / beatLen(h.time), whole = Math.floor(b), f = b - whole; return `${whole + 1}${Math.abs(f - 0.5) < 0.01 ? '½' : f > 0.01 ? '+' : ''}`; };
const MEASURE: [Tab, string][] = [['key', 'Key'], ['time', 'Time'], ['tempo', 'Tempo'], ['measure', 'Measure'], ['section', 'Section']];
const SYMBOLS: [Tab, string][] = [['marks', 'Marks'], ['technique', 'Technique'], ['dynamics', 'Dynamics'], ['directions', 'Directions'], ['lines', 'Lines'], ['repeats', 'Repeats'], ['clefs', 'Clefs'], ['chords', 'Chords'], ['lyrics', 'Lyrics']];

/** Chord symbols, one beat at a time. */
function Chords() {
  const s = useStore(), now = s.chordHere, spot = s.chordSpot, [draft, setDraft] = useState<{ at: number; text: string } | null>(null), [bad, setBad] = useState(false);
  const text = draft?.at === spot ? draft.text : now, ideas = s.chordIdeas;
  /** Keep what was typed. Something that isn't a chord stays in the box. */
  const keep = () => { if (draft?.at !== spot) return true; const ok = s.putChord(draft.text); setBad(!ok); if (ok) setDraft(null); return ok; };
  const go = (by: 1 | -1) => { if (keep()) s.chordStep(by); };
  return (
    <form class="line" onSubmit={(e) => { e.preventDefault(); go(1); }}>
      <button type="button" class="icon" aria-label="Beat before" title="Beat before" onClick={() => go(-1)}><ChevronLeft /></button>
      <input class="chordbox" aria-label="Chord" placeholder="Chord" maxLength={20} autocomplete="off" autocapitalize="sentences" autocorrect="off" spellcheck={false} enterkeyhint="next" value={text} onInput={(e) => { setBad(false); setDraft({ at: spot, text: e.currentTarget.value }); }} onBlur={keep} />
      <button class="icon" aria-label="Next beat" title="Next beat"><ChevronRight /></button>
      {ideas.length > 0 && <span class="soft">Sounds like</span>}
      {ideas.map((x) => <button type="button" key={x} class="btn" aria-pressed={x === now} onClick={() => { setDraft(null); setBad(false); s.putChord(x === now ? '' : x); }}>{showChord(x)}</button>)}
      {bad ? <span class="warn" role="alert">Sharp doesn’t know that chord. Try Am7, Bb or D/F#.</span> : !ideas.length && <span class="soft">Type a chord like Am7, Bb or D/F#.</span>}
    </form>
  );
}
/** The words of one voice, typed in one go and spread over its notes. */
function Lyrics() {
  const s = useStore(), { v, from } = s.lyricSpot, at = `${s.score!.id} ${v} ${from} ${s.verse}`, [draft, setDraft] = useState<{ at: string; text: string; over: number } | null>(null), mine = draft?.at === at ? draft : null;
  return (
    <div class="line words">
      <label class="field">Verse<select value={s.verse} onChange={(e) => s.setVerse(+e.currentTarget.value)}>{Array.from({ length: VERSES }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}</select></label>
      <textarea aria-label="Lyrics" rows={2} maxLength={5000} placeholder="A-ma-zing grace, how sweet the sound" autocapitalize="off" value={mine?.text ?? s.lyrics}
        onInput={(e) => { const text = e.currentTarget.value; setDraft({ at, text, over: s.setLyrics(text) }); }} onBlur={() => { setDraft(null); s.doneTyping(); }} />
      <span class="soft">{mine?.over ? <strong>{mine.over === 1 ? 'The last syllable has' : `The last ${mine.over} syllables have`} no note yet.</strong> : <>A hyphen splits a word between notes. <b>_</b> holds it over one more note, <b>*</b> skips a note.</>}</span>
    </div>
  );
}

const SAYINGS = ['gently', 'with feeling', 'flowing', 'mysterious', 'dolce', 'espressivo', 'legato', 'rubato', 'simile', 'L.H.', 'R.H.'];
/** Words over the music. */
function Directions() {
  const s = useStore(), t = s.targets[0], now = t?.text ?? '', [draft, setDraft] = useState<{ id: string; text: string } | null>(null), text = draft && draft.id === t?.id ? draft.text : now;
  const keep = () => { if (draft && draft.id === t?.id && draft.text.trim() !== now) s.direct(draft.text); setDraft(null); };
  return (
    <form class="line" onSubmit={(e) => { e.preventDefault(); keep(); }}>
      <input class="chordbox long" aria-label="Direction" placeholder="How to play it" maxLength={WORDS} autocomplete="off" enterkeyhint="done" value={text} onInput={(e) => t && setDraft({ id: t.id, text: e.currentTarget.value })} onBlur={keep} />
      <div class="chips">{SAYINGS.map((x) => <button type="button" key={x} class="btn" aria-pressed={x === now} onClick={() => { setDraft(null); s.direct(x === now ? '' : x); }}>{x}</button>)}</div>
    </form>
  );
}
/** Names for the parts of a piece, and a quick way to get to each. */
function Section() {
  const s = useStore(), { m } = s.here(), all = sections(s.score!), now = all.find((x) => x.m === m)?.name ?? '', [draft, setDraft] = useState<{ m: number; text: string } | null>(null), text = draft?.m === m ? draft.text : now;
  const keep = () => { if (draft?.m === m) s.section(m, draft.text); setDraft(null); };
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], next = letters.find((x) => !all.some((q) => q.name === x)), ideas = [...(next ? [next] : []), 'Intro', 'Theme', 'Verse', 'Chorus', 'Bridge', 'Ending'];
  return <>
    <form class="line" onSubmit={(e) => { e.preventDefault(); keep(); }}>
      <input class="chordbox long" aria-label="Section name" placeholder="Name this section" maxLength={40} autocomplete="off" enterkeyhint="done" value={text} onInput={(e) => setDraft({ m, text: e.currentTarget.value })} onBlur={keep} />
      <div class="chips">{now && <button type="button" class="btn danger" onClick={() => { setDraft(null); s.section(m, ''); }}>Remove</button>}{ideas.filter((x) => x !== now).map((x) => <button type="button" key={x} class="btn" onClick={() => { setDraft(null); s.section(m, x); }}>{x}</button>)}</div>
    </form>
    {all.length > 0 && <div class="line"><span class="soft">Go to</span><div class="chips" role="group" aria-label="Go to a section">{all.map((x) => <button key={x.m} class="btn" aria-pressed={x.m === m} onClick={() => s.goTo(x.m)}>{x.name} <small>{x.m + 1}</small></button>)}</div></div>}
  </>;
}
/** A wavy line with an arrow when it runs down. */
const Wave = ({ down }: { down?: boolean }) => <svg width="24" height="34" viewBox="0 0 24 34" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 2q5 3.5 0 7t0 7 0 7 0 6" />{down ? <path d="M7 27l5 6 5-6z" fill="currentColor" stroke="none" /> : <path d="M7 7l5-6 5 6z" fill="currentColor" stroke="none" />}</svg>;
const Strokes = ({ n }: { n: number }) => <svg width="24" height="34" viewBox="0 0 24 34" stroke="currentColor"><path d="M15 27V2" stroke-width="1.6" />{Array.from({ length: n }, (_, i) => <path key={i} d={`M9 ${14 + (i - (n - 1) / 2) * 6.5}l12-4`} stroke-width="3.2" />)}<ellipse cx="10.5" cy="28" rx="5" ry="3.7" transform="rotate(-20 10.5 28)" fill="currentColor" stroke="none" /></svg>;

/** Everything that goes on the page besides notes. It lies over the bottom of the music. */
export function Panel({ tab }: { tab: Tab }) {
  const s = useStore(), [how, setHow] = useState<'sign' | 'up' | 'down'>('sign'), h = s.here(), { m } = h, time = `${h.time.num}/${h.time.den}`;
  const t = s.targets, ids = new Set(t.map((e) => e.id)), [from, to] = s.signSpan, grace = s.graceFor;
  const lit = new Set((s.score!.lines ?? []).filter((l) => ids.has(l.a) || ids.has(l.b)).map((l) => l.kind));
  const line = (k: LineKind, name: string, icon: ComponentChildren, label?: string) => <Sym key={k} on={lit.has(k)} go={() => s.line(k)} name={name} label={label}>{icon}</Sym>;
  const { staffs, to: until } = s.clefSpan, one = staffInfo(s.score!, staffs[0] ?? 0), who = partsOf(s.score!).length > 1 ? partName(s.score!, one.pi) + (one.label ? `, ${one.label.toLowerCase()}` : '') : `the ${one.label.toLowerCase() || 'staff'}`;
  const hand = staffs.length > 1 ? (one.n === 2 && partsOf(s.score!).length === 1 ? 'both hands' : 'these staves') : who;
  const clefHint = !staffs.length ? 'Tap a note on the staff you want to change.' : until !== null ? `For the selected notes in ${hand}, then it changes back.` : `For ${hand}, from ${s.sel.size ? 'this note' : 'the marker'} on. Or select a few notes first.`;
  if (grace) {
    const g = s.score!.events.find((e) => e.id === grace.id)?.grace;
    return <div class="line"><span class="pulse" /><strong>Play the grace notes{g ? `: ${g.notes.length} so far` : ''}</strong><span class="soft">Backspace takes the last one off.</span><button class="btn main push" onClick={() => s.startGrace(grace.slash)}>Done</button></div>;
  }
  return (
    <div class="symbols">
      <div class="line tabs">
        {ofMeasure(tab) ? <Pick label="Key, time, tempo and measures" value={tab} set={(t) => s.openTab(t)} options={MEASURE} /> : <Pick label="Kind of symbol" value={tab} set={(t) => s.openTab(t)} options={SYMBOLS} />}
        {tab === 'key' && <Pick label="What to change" value={how} set={setHow} options={[['sign', 'Signature only'], ['up', 'Notes up'], ['down', 'Notes down']]} />}
        <span class="soft">{tab === 'measure' ? 'Tap the music to choose another measure.' : tab === 'section' ? `Starts at measure ${m + 1}. Tap the music to choose another.` : tab === 'key' && how !== 'sign' ? 'Moves every note and chord symbol in the piece.' : tab === 'directions' ? `Goes over ${s.sel.size ? 'the selected note' : 'the last note'}. Tap a note to choose another.` : tab === 'technique' && s.fingerSpot && s.sel.size ? 'After each finger, Sharp goes on to the next note.' : ofMeasure(tab) ? (m ? `From measure ${m + 1} on. Tap the music to choose another.` : 'From the start. Tap the music to choose another measure.') : tab === 'clefs' ? clefHint : tab === 'chords' ? `At measure ${s.here(s.chordSpot).m + 1}, beat ${beatName(s)}. Tap the music to choose another place.` : tab === 'lyrics' ? (s.sel.size ? 'From the selected note on.' : 'For the whole line of music. Tap a note to start from there.') : tab === 'repeats' ? `Goes on ${from === to ? `measure ${from + 1}` : `measures ${from + 1} to ${to + 1}`}. Tap the music to choose another.` : s.sel.size ? 'Goes on the selected notes. Tap again to remove.' : 'Goes on the last note. Tap a note to choose another.'}</span>
        {!ofMeasure(tab) && !['clefs', 'chords', 'lyrics', 'directions'].includes(tab) && <button class="btn" onClick={() => s.clearSymbols()}>Clear symbols</button>}
        <button class="icon plain shut" aria-label="Close" onClick={() => s.openTab(null)}><X /></button>
      </div>
      {tab === 'section' && <Section />}
      {tab === 'directions' && <Directions />}
      {tab === 'key' && <div class="options wide" role="group" aria-label="Key">
        {keysFor(h.fifths).map(([k, name]) => { const [major, minor] = name.split(' / '); return <button key={k} class="btn" aria-pressed={k === h.fifths} onClick={() => (how === 'sign' ? s.key(m, k) : s.moveKey(m, k, how === 'up'))}>{major}<small>{minor}</small></button>; })}
      </div>}
      {tab === 'time' && <div class="options" role="group" aria-label="Time signature">
        {timesFor(time).map((t) => <button key={t} class="btn" aria-pressed={t === time} onClick={() => { const [a, b] = t.split('/').map(Number); s.time(m, a, b); }}>{t}</button>)}
      </div>}
      {tab === 'measure' && <div class="line">
        <button class="btn" onClick={() => s.measure('insert', m)}>Insert a measure here</button>
        <button class="btn" onClick={() => s.measure('append', m, 4)}>Add 4 at the end</button>
        <button class="btn danger" onClick={() => s.measure('delete', m)}>Delete measure {m + 1}</button>
        <button class="btn" onClick={() => { s.panel = null; s.selectAll(); }}>Select every note</button>
        <Switch on={!!s.score!.showAllRests} set={() => s.toggleRests()}>Show rests in silent voices</Switch>
      </div>}
      {tab === 'marks' && <div class="syms">
        {MARK.map(([k, g, n]) => <Sym key={k} music on={t.length > 0 && t.every((e) => e.marks?.includes(k))} go={() => s.mark(k)} name={n}>{g}</Sym>)}
        <Sym music on={!!t[0]?.grace?.slash} go={() => s.startGrace(true)} name="Grace" label="Grace note, slashed">{'\uE560'}</Sym>
        <Sym music on={!!t[0]?.grace && !t[0].grace.slash} go={() => s.startGrace(false)} name="Long grace" label="Grace note, unslashed">{'\uE562'}</Sym>
      </div>}
      {tab === 'technique' && <div class="syms even">
        {[1, 2, 3, 4, 5].map((f) => <Sym key={f} on={s.fingerSpot?.n.finger === f} go={() => s.finger(f)} name={['Thumb', '2nd', '3rd', '4th', 'Little'][f - 1]} label={`Finger ${f}`}><span class="num">{f}</span></Sym>)}
        <Sym on={t.length > 0 && t.every((e) => e.marks?.includes('roll'))} go={() => s.mark('roll')} name="Roll up" label="Rolled chord, from the bottom up"><Wave /></Sym>
        <Sym on={t.length > 0 && t.every((e) => e.marks?.includes('rollDown'))} go={() => s.mark('rollDown')} name="Roll down" label="Rolled chord, from the top down"><Wave down /></Sym>
        <Sym on={t.some((e) => e.marks?.includes('shake'))} go={() => s.shake()} name="Two-note" label="Tremolo between two notes"><svg width="42" height="34" viewBox="0 0 42 34" stroke="currentColor"><path d="M10 28V4M40 24V2" stroke-width="1.6" />{[0, 6.5, 13].map((y) => <path key={y} d={`M14 ${8 + y}l22-3`} stroke-width="3.2" />)}<ellipse cx="5.8" cy="29" rx="5" ry="3.6" transform="rotate(-20 5.8 29)" fill="currentColor" stroke="none" /><ellipse cx="35.8" cy="25" rx="5" ry="3.6" transform="rotate(-20 35.8 25)" fill="currentColor" stroke="none" /></svg></Sym>
        {([3, 2, 1] as const).map((n) => <Sym key={n} on={t.length > 0 && t.every((e) => e.marks?.includes(`trem${n}`))} go={() => s.mark(`trem${n}`)} name={n === 3 ? 'Tremolo' : n === 2 ? '16ths' : '8ths'} label={n === 3 ? 'Tremolo, repeats the note fast' : `Repeat the note in ${n === 2 ? '16ths' : '8ths'}`}><Strokes n={n} /></Sym>)}
        <Sym on={lit.has('gliss')} go={() => s.gliss()} name="Gliss." label="Glissando into the next note"><Pin d="M4 20L38 5" /></Sym>
      </div>}
      {tab === 'dynamics' && <div class="syms">
        {DYNS.map((d: Dyn) => <Sym key={d} music on={t[0]?.dyn === d} go={() => s.dynamic(d)} name={d} label={`Dynamic ${d}`}>{DYN_GLYPH[d]}</Sym>)}
        {line('cresc', 'Crescendo', <Pin d="M39 4L3 12L39 20" />)}
        {line('dim', 'Diminuendo', <Pin d="M3 4L39 12L3 20" />)}
      </div>}
      {tab === 'lines' && <div class="syms">
        {line('slur', 'Slur', <Arc />)}
        <Sym go={() => s.tie()} name="Tie" label="Tie to the next note"><svg width="42" height="24" viewBox="0 0 42 24" fill="currentColor"><ellipse cx="7" cy="7" rx="5" ry="3.7" transform="rotate(-20 7 7)" /><ellipse cx="35" cy="7" rx="5" ry="3.7" transform="rotate(-20 35 7)" /><path d="M7 14q14 12 28 0q-14 8-28 0z" /></svg></Sym>
        {line('pedal', 'Pedal', <span style={{ font: '400 24px/0 Leland' }}>{'\uE650'}</span>)}
        {line('8va', '8va', '8va', '8va, sounds an octave higher than written')}
        {line('15ma', '15ma', '15ma', '15ma, sounds two octaves higher than written')}
        {line('8vb', '8vb', '8vb', '8vb, sounds an octave lower than written')}
        {line('15mb', '15mb', '15mb', '15mb, sounds two octaves lower than written')}
        {line('cresc', 'Crescendo', <Pin d="M39 4L3 12L39 20" />)}
        {line('dim', 'Diminuendo', <Pin d="M3 4L39 12L3 20" />)}
      </div>}
      {tab === 'tempo' && <div class="syms">
        <TempoField key={m} value={h.bpm} set={(n) => s.tempo(m, n)} late beat={beatLen(h.time) / PPQ} slow={s.watch.playing ? s.watch.speed : 1} />
        {line('rit', 'Ritardando', 'rit.')}
        {line('accel', 'Accelerando', 'accel.')}
        <Sym on={!!t[0]?.aTempo} go={() => s.aTempo()} name="A tempo">a tempo</Sym>
      </div>}
      {tab === 'clefs' && <div class="syms">
        <Sym music on={s.hasClef('treble')} go={() => s.clef('treble')} name="Treble clef">{'\uE050'}</Sym>
        <Sym music on={s.hasClef('bass')} go={() => s.clef('bass')} name="Bass clef">{'\uE062'}</Sym>
        <Sym music on={s.hasClef('alto')} go={() => s.clef('alto')} name="Alto clef">{'\uE05C'}</Sym>
      </div>}
      {tab === 'chords' && <Chords />}
      {tab === 'lyrics' && <Lyrics />}
      {tab === 'repeats' && <div class="syms">
        {SIGN.map(([k, g, name, music, n]) => <Sym key={k + (n ?? '')} music={music} on={s.hasSign(k, n)} go={() => s.sign(k, n)} name={name} label={/^al /.test(name) ? `${g} ${name}` : undefined}>{g}</Sym>)}
      </div>}
    </div>
  );
}
