import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { Bug, ChevronDown, X } from 'lucide-preact';
import { store } from '../store';

export function useStore() {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  // Not useEffect: that waits for the next frame, and scores can finish loading before then without anyone hearing about it.
  useLayoutEffect(() => store.subscribe(() => bump(0)), []);
  return store;
}
/** A phone, upright or lying down. Not a tablet whose keyboard is up. */
const PHONE = '(max-width:700px),(max-height:480px) and (max-width:950px)';
export function useSmall() {
  const [is, set] = useState(() => matchMedia(PHONE).matches);
  useEffect(() => { const m = matchMedia(PHONE), f = () => set(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return is;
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
/** Shown on every screen and in every window, once the server takes reports. */
export const BugButton = ({ plain }: { plain?: boolean }) => (useStore().cloud.reports ? <button type="button" class={'icon bug' + (plain ? ' plain push' : '')} aria-label="Report a problem" title="Report a problem" onClick={() => store.report(true)}><Bug /></button> : null);
export function Sheet({ title, onClose, children, actions, bug = true }: { title: string; onClose: () => void; children: ComponentChildren; actions?: ComponentChildren; bug?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} class="sheet" aria-label={title} onClose={() => { if (!ref.current?.open) onClose(); /* else it was only set aside */ }} onClick={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <div class="sheet-in">
        <div class="titled"><h2>{title}</h2>{bug && <BugButton plain />}<button class="icon plain push" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></div>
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
/** A choice folded up into one button. Its options open upward. extra: more to set below them. */
export function Menu<T extends string | number>({ label, value, options, set, children, extra }: { label: string; value: T; options: [T, string, string?][]; set: (v: T) => void; children: ComponentChildren; extra?: ComponentChildren }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    ref.current!.querySelector<HTMLElement>('[aria-checked=true]')?.focus({ preventScroll: true });
    const away = (e: Event) => { if (!ref.current!.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      const all = [...ref.current!.querySelectorAll<HTMLElement>('.menu [role=radio]')], by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (e.key !== 'Escape' && !by) return;
      e.preventDefault(); e.stopPropagation();
      if (by) all[(all.indexOf(document.activeElement as HTMLElement) + by + all.length) % all.length].focus();
      else { setOpen(false); ref.current!.querySelector('button')!.focus(); }
    };
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div class="menubox" ref={ref}>
      <button type="button" class="btn" aria-label={`${label}: ${options.find(([v]) => v === value)?.[1] ?? ''}`} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>{children}<ChevronDown class="chev" /></button>
      {open && <div class="menu">
        <div role="radiogroup" aria-label={label}>{options.map(([v, text, more]) => <button type="button" key={String(v)} role="radio" aria-checked={v === value} onClick={() => { set(v); setOpen(false); }}>{text}{more && <small>{more}</small>}</button>)}</div>
        {extra}
      </div>}
    </div>
  );
}
export const KEY_NAMES: [number, string][] = [
  [0, 'C major / A minor'], [1, 'G major / E minor'], [2, 'D major / B minor'], [3, 'A major / F♯ minor'], [4, 'E major / C♯ minor'], [5, 'B major / G♯ minor'], [6, 'F♯ major / D♯ minor'],
  [-1, 'F major / D minor'], [-2, 'B♭ major / G minor'], [-3, 'E♭ major / C minor'], [-4, 'A♭ major / F minor'], [-5, 'D♭ major / B♭ minor'], [-6, 'G♭ major / E♭ minor'],
];
/** All the keys to choose from, and the one in use if it is a rare one: number, major name, minor name. */
export const keysFor = (now: number) => (KEY_NAMES.some(([k]) => k === now) ? KEY_NAMES : [...KEY_NAMES, [now, now > 0 ? 'C♯ major / A♯ minor' : 'C♭ major / A♭ minor'] as [number, string]]);
export const timesFor = (now: string) => (TIMES.includes(now) ? TIMES : [...TIMES, now]);
export const TIMES = ['4/4', '3/4', '2/4', '6/8', '9/8', '12/8', '3/8', '2/2', '5/4', '5/8', '7/8'];
export const KeySelect = ({ value, set }: { value: number; set: (n: number) => void }) => (
  <label class="field">Key<select value={value} onChange={(e) => set(+e.currentTarget.value)}>
    {keysFor(value).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
  </select></label>
);
export const TimeSelect = ({ value, set }: { value: string; set: (n: string) => void }) => (
  <label class="field">Time signature<select value={value} onChange={(e) => set(e.currentTarget.value)}>
    {timesFor(value).map((t) => <option key={t}>{t}</option>)}
  </select></label>
);
/** Tempo box with a tap-along button. late: wait until the tapping is over, so that it is one step to undo.
 *  beat: the length of a beat in quarter notes. slow: how fast the video plays that is being tapped along to. */
export function TempoField({ value, set, late, beat = 1, slow = 1 }: { value: number; set: (n: number) => void; late?: boolean; beat?: number; slow?: number }) {
  const taps = useRef<number[]>([]), wait = useRef<{ n: number; timer: number } | null>(null), [heard, setHeard] = useState<number | null>(null), keep = useRef(set); keep.current = set;
  const done = () => { const w = wait.current; if (!w) return; clearTimeout(w.timer); wait.current = null; keep.current(w.n); setHeard(null); };
  useEffect(() => done, []);
  const tap = () => {
    const now = performance.now(), t = taps.current;
    if (t.length && now - t[t.length - 1] > 2500) t.length = 0;
    t.push(now); if (t.length > 9) t.shift();
    if (t.length < 3) return;
    const n = Math.min(300, Math.max(20, Math.round((60000 * beat) / ((now - t[0]) / (t.length - 1)) / slow)));
    if (!late) return set(n);
    if (wait.current) clearTimeout(wait.current.timer);
    setHeard(n); wait.current = { n, timer: window.setTimeout(done, 1300) };
  };
  return (
    <div class="field"><label for="tempo">Tempo (♩ per minute)</label><span class="titled">
      <button type="button" class="btn" onClick={tap}>Tap the beat</button>
      <Typed id="tempo" type="number" inputMode="numeric" min="20" max="300" value={String(heard ?? value)} save={(x) => { const n = Math.round(+x); if (n >= 20 && n <= 300) set(n); }} />
    </span></div>
  );
}

/** A box that saves when you leave it. The screen may redraw while you type, so what you've typed so far is kept here. */
export function Typed({ value, save, area, ...rest }: {
  value: string; save: (text: string) => void; area?: boolean; id?: string; class?: string; type?: 'number' | 'text'; inputMode?: 'numeric';
  min?: string; max?: string; rows?: number; maxLength?: number; placeholder?: string; 'aria-label'?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null), text = draft ?? value, end = () => setDraft(null);
  type E = { currentTarget: { value: string } };
  const type = (e: E) => setDraft(e.currentTarget.value), keep = (e: E) => { save(e.currentTarget.value); end(); };
  if (area) { const { rows, maxLength } = rest; return <textarea rows={rows} maxLength={maxLength} value={text} onInput={type} onChange={keep} onBlur={end} />; }
  const { type: kind = 'text', rows: _, ...own } = rest;
  return kind === 'number' ? <input {...own} type="number" value={text} onInput={type} onChange={keep} onBlur={end} /> : <input {...own} type="text" value={text} onInput={type} onChange={keep} onBlur={end} />;
}
