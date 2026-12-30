import { useState } from 'preact/hooks';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-preact';
import { FAMILIES, INSTRUMENTS, TUNINGS, instrument } from '../instruments';
import { layout, outOfRange, partName, partsOf } from '../model';
import { Pick, Sheet, Switch, useStore, Typed } from './parts';

export const InstrumentOptions = () => <>{FAMILIES.map((f) => <optgroup key={f} label={f}>{INSTRUMENTS.filter((x) => x.family === f).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</>;

/** Everything about who plays: add, change, reorder, balance. Tapping one makes it the one you write for. */
export function Instruments({ onClose }: { onClose: () => void }) {
  const s = useStore(), score = s.score!, parts = partsOf(score), cur = s.staff.pi;
  const [adding, setAdding] = useState('');
  return (
    <Sheet title="Instruments" onClose={onClose}>
      <ul class="partlist">{parts.map((p, i) => {
        const inst = instrument(p.inst), on = i === cur, n = layout(score).filter((x) => x.pi === i).length, far = on ? outOfRange(score, i) : [], most = Math.max(2, inst.staves.length, n);
        return (
          <li key={i} class={on ? 'on' : ''}>
            <div class="titled">
              <button class="open" aria-pressed={on} onClick={() => s.choosePart(i)}><strong>{partName(score, i)}</strong>{p.name && p.name !== inst.name && <span class="soft">{inst.name}</span>}</button>
              {parts.length > 1 && <span class="group push">
                <button class="icon plain" aria-label={`Move ${partName(score, i)} up`} disabled={!i} onClick={() => s.movePart(i, -1)}><ChevronUp /></button>
                <button class="icon plain" aria-label={`Move ${partName(score, i)} down`} disabled={i === parts.length - 1} onClick={() => s.movePart(i, 1)}><ChevronDown /></button>
                <button class="icon plain" aria-label={`Remove ${partName(score, i)}`} onClick={() => s.removePart(i)}><Trash2 /></button>
              </span>}
            </div>
            {on && <>
              <label class="field">Instrument<select aria-label="Instrument" value={p.inst} onChange={(e) => s.swapPart(i, e.currentTarget.value)}><InstrumentOptions /></select></label>
              {parts.length > 1 && <label class="field">Name<Typed value={p.name ?? ''} maxLength={40} placeholder={partName(score, i)} save={(x) => s.tunePart(i, { name: x.trim() })} /></label>}
              <label class="field">Volume<input type="range" min="0" max="1" step="0.05" value={p.level ?? 1} onInput={(e) => s.tunePart(i, { level: +e.currentTarget.value })} /></label>
              {inst.strings?.length === 6 && <label class="field">Tuning<select value={p.tuning ?? ''} onChange={(e) => s.tunePart(i, { tuning: e.currentTarget.value || undefined })}><option value="">Standard</option>{Object.entries(TUNINGS).map(([k, t]) => <option key={k} value={k}>{t.name}</option>)}</select></label>}
              {inst.strings && <Switch on={!!p.tab} set={(tab) => s.tunePart(i, { tab: tab || undefined })}>Show tab under the notes</Switch>}
              {inst.reads && <Switch on={!!p.transposed} set={(on) => s.tunePart(i, { transposed: on || undefined })}>Write it the way the player reads it (in {inst.reads.in})</Switch>}
              {(inst.staves.length > 1 || n > 1) && <div class="field">Staves<Pick label="Staves" value={n} set={(x) => s.setStaves(i, x)} options={Array.from({ length: most }, (_, k) => [k + 1, String(k + 1)])} /></div>}
              {far.length > 0 && <div class="field"><span>{far.length === 1 ? '1 note is' : `${far.length} notes are`} too high or low for this instrument</span><button class="btn" onClick={() => { s.select(new Set(far)); onClose(); }}>Show</button></div>}
            </>}
          </li>
        );
      })}</ul>
      <div class="titled adder">
        <select aria-label="Instrument to add" value={adding} onChange={(e) => setAdding(e.currentTarget.value)}><option value="" disabled>Choose an instrument…</option><InstrumentOptions /></select>
        <button class="btn main" disabled={!adding} onClick={() => { s.addPart(adding); setAdding(''); }}><Plus />Add</button>
      </div>
    </Sheet>
  );
}
