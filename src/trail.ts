// The last few things that were tapped and what went wrong, kept in memory only. It leaves the device when someone sends a problem report, and they can read it first.
const MOST = 25, taps: string[] = [], faults: string[] = [];
const clean = (t: string) => t.replace(/\S+@\S+/g, '(email)').replace(/\s+/g, ' ').trim().slice(0, 60);
const keep = (list: string[], t: string, most: number) => { list.push(`${new Date().toTimeString().slice(0, 8)} ${t}`); if (list.length > most) list.shift(); };

/** What a tap was on, by the name of the button. Never names of scores, and never what was typed. */
export function nameOf(el: Element): string {
  if (el.closest('.scores,.found')) return '(an item in a list)';
  const b = el.closest('button,select,a,[role=switch]');
  if (b) return clean(b.getAttribute('aria-label') || (b.tagName === 'SELECT' ? b.closest('label')?.firstChild?.textContent ?? 'a menu' : b.textContent ?? '')) || 'a button';
  return el.closest('.music') ? '(the music)' : '';
}
export function watch() {
  addEventListener('click', (e) => { const n = e.target instanceof Element ? nameOf(e.target) : ''; if (n) keep(taps, n, MOST); }, true);
  addEventListener('error', (e) => keep(faults, `${clean(String(e.message)).slice(0, 200)} ${(e.error?.stack ?? '').split('\n').slice(1, 4).join(' ').replace(/https?:\/\/[^/]+/g, '').slice(0, 300)}`, 8));
  addEventListener('unhandledrejection', (e) => keep(faults, String(e.reason?.stack ?? e.reason).replace(/\S+@\S+\.\S+/g, '(email)').replace(/https?:\/\/[^/]+/g, '').slice(0, 400), 8));
}
/** Something that failed and was dealt with, but whose reason could help. */
export const fault = (t: string) => keep(faults, t.replace(/\S+@\S+\.\S+/g, '(email)').replace(/https?:\/\/\S+/g, '(address)').slice(0, 300), 8);
export const trail = () => ({ taps: [...taps], faults: [...faults] });
