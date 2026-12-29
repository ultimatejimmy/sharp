import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { DYNS, partName, partsOf, staffInfo, type Dyn, type LineKind, type Mark, type SignKind } from '../model';
import { DYN_GLYPH } from '../render';
import { Lengths } from './Dock';
import { Pick, useStore } from './parts';

type Tab = 'clefs' | 'marks' | 'dynamics' | 'lines' | 'tempo' | 'repeats';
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

export function Symbols({ openTempo }: { openTempo: () => void }) {
  const s = useStore();
  const [tab, setTab] = useState<Tab>('marks');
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
      <div class="line">
        <Pick label="Kind of symbol" value={tab} set={setTab} options={[['marks', 'Notes & marks'], ['dynamics', 'Dynamics'], ['lines', 'Slurs & lines'], ['tempo', 'Tempo'], ['repeats', 'Repeats'], ['clefs', 'Clefs']]} />
        <span class="soft">{tab === 'clefs' ? clefHint : tab === 'repeats' ? `Goes on ${from === to ? `measure ${from + 1}` : `measures ${from + 1} to ${to + 1}`}. Tap the music to choose another.` : s.sel.size ? 'Goes on the selected notes. Tap again to remove.' : 'Goes on the last note. Tap a note to choose another.'}</span>
        {tab !== 'clefs' && <button class="btn push" onClick={() => s.clearSymbols()}>Clear symbols</button>}
      </div>
      {tab === 'marks' && <>
        <div class="syms">
          {MARK.map(([k, g, n]) => <Sym key={k} music on={t.length > 0 && t.every((e) => e.marks?.includes(k))} go={() => s.mark(k)} name={n}>{g}</Sym>)}
          <Sym music on={!!t[0]?.grace?.slash} go={() => s.startGrace(true)} name="Grace" label="Grace note, slashed">{'\uE560'}</Sym>
          <Sym music on={!!t[0]?.grace && !t[0].grace.slash} go={() => s.startGrace(false)} name="Long grace" label="Grace note, unslashed">{'\uE562'}</Sym>
        </div>
        <Lengths />
      </>}
      {tab === 'dynamics' && <div class="syms">
        {DYNS.map((d: Dyn) => <Sym key={d} music on={t[0]?.dyn === d} go={() => s.dynamic(d)} name={d} label={`Dynamic ${d}`}>{DYN_GLYPH[d]}</Sym>)}
        {line('cresc', 'Crescendo', <Pin d="M39 4L3 12L39 20" />)}
        {line('dim', 'Diminuendo', <Pin d="M3 4L39 12L3 20" />)}
      </div>}
      {tab === 'lines' && <div class="syms">
        {line('slur', 'Slur', <Arc />)}
        {line('pedal', 'Pedal', <span style={{ font: '400 24px/0 Leland' }}>{'\uE650'}</span>)}
        {line('8va', '8va', '8va', '8va, sounds an octave higher than written')}
        {line('15ma', '15ma', '15ma', '15ma, sounds two octaves higher than written')}
        {line('8vb', '8vb', '8vb', '8vb, sounds an octave lower than written')}
        {line('15mb', '15mb', '15mb', '15mb, sounds two octaves lower than written')}
        {line('cresc', 'Crescendo', <Pin d="M39 4L3 12L39 20" />)}
        {line('dim', 'Diminuendo', <Pin d="M3 4L39 12L3 20" />)}
      </div>}
      {tab === 'tempo' && <div class="syms">
        <Sym go={openTempo} name="Set tempo">♩=</Sym>
        {line('rit', 'Ritardando', 'rit.')}
        {line('accel', 'Accelerando', 'accel.')}
        <Sym on={!!t[0]?.aTempo} go={() => s.aTempo()} name="A tempo">a tempo</Sym>
        <Sym music on={t.length > 0 && t.every((e) => e.marks?.includes('fermata'))} go={() => s.mark('fermata')} name="Fermata">{'\uE4C0'}</Sym>
      </div>}
      {tab === 'clefs' && <div class="syms">
        <Sym music on={s.hasClef('treble')} go={() => s.clef('treble')} name="Treble clef">{'\uE050'}</Sym>
        <Sym music on={s.hasClef('bass')} go={() => s.clef('bass')} name="Bass clef">{'\uE062'}</Sym>
        <Sym music on={s.hasClef('alto')} go={() => s.clef('alto')} name="Alto clef">{'\uE05C'}</Sym>
      </div>}
      {tab === 'repeats' && <div class="syms">
        {SIGN.map(([k, g, name, music, n]) => <Sym key={k + (n ?? '')} music={music} on={s.hasSign(k, n)} go={() => s.sign(k, n)} name={name} label={/^al /.test(name) ? `${g} ${name}` : undefined}>{g}</Sym>)}
      </div>}
    </div>
  );
}
