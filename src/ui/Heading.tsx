import { useState } from 'preact/hooks';
import { PanelsTopLeft, Pencil } from 'lucide-preact';
import { bylines, type Head } from '../model';
import { Sheet, useStore } from './parts';

/** Title, names and notes, laid out the way printed music does it. Tap to change them. */
export function Heading({ part, more }: { part: string; more: () => void }) {
  const s = useStore(), x = s.score!, h = x.head ?? {}, { left, right } = bylines(x), [open, setOpen] = useState(false);
  return (
    <>
      <div class="heading" onClick={() => setOpen(true)}>
        <h1>{x.title}</h1>
        {part && <p><strong>{part}</strong></p>}
        {h.subtitle && <p class="sub">{h.subtitle}</p>}
        <button class="btn edit" aria-label="Edit title, composer, arranger and more"><Pencil />{left.length || right.length || h.subtitle ? 'Edit' : 'Add composer, arranger…'}</button>
        {(left.length > 0 || right.length > 0) && <div class="names"><p>{left.map((t) => <span key={t}>{t}</span>)}</p><p>{right.map((t) => <span key={t}>{t}</span>)}</p></div>}
        {h.notes && <p class="notes">{h.notes}</p>}
      </div>
      {open && <HeadingSheet more={more} onClose={() => setOpen(false)} />}
    </>
  );
}
function HeadingSheet({ onClose, more }: { onClose: () => void; more: () => void }) {
  const s = useStore(), x = s.score!, h = x.head ?? {};
  const field = (k: keyof Head, label: string, hint: string) => <label class="stack">{label}<input value={h[k] ?? ''} maxLength={200} placeholder={hint} onChange={(e) => s.heading({ [k]: e.currentTarget.value })} /></label>;
  return (
    <Sheet title="Top of the page" onClose={onClose} actions={<button class="btn main" onClick={(e) => e.currentTarget.closest('dialog')!.close()}>Done</button>}>
      <label class="stack">Title<input value={x.title} maxLength={200} onChange={(e) => s.retitle({ title: e.currentTarget.value.trim() || 'Untitled' })} /></label>
      {field('subtitle', 'Subtitle', 'From the movie…')}
      <label class="stack">Composer<input value={x.composer} maxLength={200} onChange={(e) => s.retitle({ composer: e.currentTarget.value.trim() })} /></label>
      {field('arranger', 'Arranged by', 'Your name')}
      {field('lyricist', 'Words by', '')}
      <label class="stack">Notes for the player<textarea rows={3} maxLength={1000} value={h.notes ?? ''} onChange={(e) => s.heading({ notes: e.currentTarget.value })} /></label>
      {field('copyright', 'Copyright, at the foot of the page', '© 2026 …')}
      <button class="btn" onClick={(e) => { e.currentTarget.closest('dialog')!.close(); more(); }}><PanelsTopLeft />Header and footer on every page…</button>
    </Sheet>
  );
}
