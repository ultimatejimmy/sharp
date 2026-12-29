import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useReducer, useRef } from 'preact/hooks';
import { X } from 'lucide-preact';
import { store } from '../store';

export function useStore() {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  // Not useEffect: that waits for the next frame, and scores can finish loading before then without anyone hearing about it.
  useLayoutEffect(() => store.subscribe(() => bump(0)), []);
  return store;
}
export const Mark = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
    <path d="M9 4v17M15 3v17" stroke-width="2" /><path d="M5 9.5l14-3M5 17.5l14-3" stroke-width="3" />
  </svg>
);
/** Password managers put their box on the page, where an open sheet would block it. So the sheet stops being in charge for as long as f takes. */
export async function aside<T>(f: () => Promise<T>): Promise<T> {
  const d = document.querySelector<HTMLDialogElement>('dialog.sheet[open]');
  d?.close(); d?.show();
  try { return await f(); } finally { if (d?.isConnected && d.open) { d.close(); d.showModal(); } }
}
export function Sheet({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ComponentChildren; actions?: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} class="sheet" aria-label={title} onClose={() => { if (!ref.current?.open) onClose(); /* else it was only set aside */ }} onClick={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <div class="sheet-in">
        <div class="titled"><h2>{title}</h2><button class="icon plain push" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></div>
        {children}
        {actions && <div class="actions">{actions}</div>}
      </div>
    </dialog>
  );
}
export const Switch = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: ComponentChildren }) => (
  <button type="button" class="switch" role="switch" aria-checked={on} onClick={() => set(!on)}><i />{children}</button>
);
export function Pick<T extends string | number>({ label, value, options, set, wide }: { label: string; value: T | null; options: [T, ComponentChildren, string?][]; set: (v: T) => void; wide?: boolean }) {
  return (
    <div class={'pick' + (wide ? ' wide' : '')} role="radiogroup" aria-label={label}>
      {options.map(([v, text, name]) => <button type="button" key={String(v)} role="radio" aria-checked={v === value} aria-label={name} title={name} onClick={() => set(v)}>{text}</button>)}
    </div>
  );
}
export const KEY_NAMES: [number, string][] = [
  [0, 'C major / A minor'], [1, 'G major / E minor'], [2, 'D major / B minor'], [3, 'A major / F♯ minor'], [4, 'E major / C♯ minor'], [5, 'B major / G♯ minor'], [6, 'F♯ major / D♯ minor'],
  [-1, 'F major / D minor'], [-2, 'B♭ major / G minor'], [-3, 'E♭ major / C minor'], [-4, 'A♭ major / F minor'], [-5, 'D♭ major / B♭ minor'], [-6, 'G♭ major / E♭ minor'],
];
export const TIMES = ['4/4', '3/4', '2/4', '6/8', '9/8', '12/8', '3/8', '2/2', '5/4', '5/8', '7/8'];
export const KeySelect = ({ value, set }: { value: number; set: (n: number) => void }) => (
  <label class="field">Key<select value={value} onChange={(e) => set(+e.currentTarget.value)}>
    {(KEY_NAMES.some(([k]) => k === value) ? KEY_NAMES : [...KEY_NAMES, [value, value > 0 ? 'C♯ major / A♯ minor' : 'C♭ major / A♭ minor'] as [number, string]]).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
  </select></label>
);
export const TimeSelect = ({ value, set }: { value: string; set: (n: string) => void }) => (
  <label class="field">Time signature<select value={value} onChange={(e) => set(e.currentTarget.value)}>
    {(TIMES.includes(value) ? TIMES : [...TIMES, value]).map((t) => <option key={t}>{t}</option>)}
  </select></label>
);
/** Tempo box with a tap-along button. */
export function TempoField({ value, set }: { value: number; set: (n: number) => void }) {
  const taps = useRef<number[]>([]);
  const tap = () => {
    const now = performance.now(), t = taps.current;
    if (t.length && now - t[t.length - 1] > 2500) t.length = 0;
    t.push(now); if (t.length > 6) t.shift();
    if (t.length > 2) set(Math.min(300, Math.max(20, Math.round(60000 / ((now - t[0]) / (t.length - 1))))));
  };
  return (
    <div class="field"><label for="tempo">Tempo (♩ per minute)</label><span class="titled">
      <button type="button" class="btn" onClick={tap}>Tap the beat</button>
      <input id="tempo" type="number" inputMode="numeric" min="20" max="300" value={value} onChange={(e) => { const n = Math.round(+e.currentTarget.value); if (n >= 20 && n <= 300) set(n); else e.currentTarget.value = String(value); }} />
    </span></div>
  );
}
