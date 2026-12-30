import { useEffect, useState } from 'preact/hooks';
import { call } from '../cloud';
import { partsOf } from '../model';
import { store } from '../store';
import { trail } from '../trail';
import { MIDI_TEXT } from './Dock';
import { Sheet, useStore } from './parts';

/** Kept until it is sent, so closing the window loses nothing. */
let draft = '';

async function facts(): Promise<string> {
  const s = store, sc = s.score, { taps, faults } = trail();
  const version = (await globalThis.caches?.keys().catch(() => []) ?? []).find((k) => /^sharp-[0-9a-f]{12}$/.test(k)) ?? 'unknown';
  return [
    `Version: ${version}`, `Device: ${navigator.userAgent}`,
    `Screen: ${innerWidth} x ${innerHeight}, ${devicePixelRatio}x${matchMedia('(display-mode: standalone)').matches ? ', installed' : ''}${navigator.maxTouchPoints ? `, ${navigator.maxTouchPoints} fingers` : ''}`,
    `MIDI: ${MIDI_TEXT[s.midi]}`, `Theme: ${s.set.theme}, music size: ${Math.round(s.set.zoom * 100)}%`,
    ...(sc ? [`Score: ${sc.measures} measures, ${sc.events.length} notes and chords, ${partsOf(sc).map((p) => p.inst).join(', ')}`] : []),
    ...(faults.length ? ['', 'Errors:', ...faults] : []), ...(taps.length ? ['', 'Last taps:', ...taps] : []),
  ].join('\n');
}
export function Report({ onClose }: { onClose: () => void }) {
  const s = useStore(), [text, setText] = useState(draft), [about, setAbout] = useState(''), [busy, setBusy] = useState(false), [sent, setSent] = useState(false), [wrong, setWrong] = useState('');
  useEffect(() => { void facts().then(setAbout); }, []);
  const send = async () => {
    setBusy(true); setWrong('');
    try {
      await call('report', { text, about });
      draft = ''; setSent(true);
    } catch (e) { setWrong((e as Error).message); setBusy(false); }
  };
  if (sent) return <Sheet title="Report a problem" bug={false} onClose={onClose} actions={<button class="btn main" onClick={onClose}>Done</button>}><p>Sent. Thank you!</p></Sheet>;
  if (!s.cloud.me) return <Sheet title="Report a problem" bug={false} onClose={onClose}><p>Sign in first, so strangers can’t flood the list. On the first screen, tap the cloud button at the top, then come back here.</p></Sheet>;
  return (
    <Sheet title="Report a problem" bug={false} onClose={onClose} actions={<button class="btn main" disabled={busy || text.trim().length < 3} onClick={send}>{busy ? 'Sending…' : 'Send'}</button>}>
      <label class="stack">What went wrong?<textarea rows={4} maxLength={3000} value={text} placeholder="What did you do, and what happened?" onInput={(e) => setText((draft = e.currentTarget.value))} /></label>
      <details class="about"><summary>What else gets sent</summary><pre>{about}</pre></details>
      <p class="soft">Anyone can read this on GitHub, so leave out names and other private things. Your name, email address and score are not sent.</p>
      {wrong && <p role="alert" class="wrong">{wrong}</p>}
    </Sheet>
  );
}
