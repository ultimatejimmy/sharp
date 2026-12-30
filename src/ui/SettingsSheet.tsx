import { useState } from 'preact/hooks';
import { Bug } from 'lucide-preact';
import { Report } from './Report';
import { Pick, Sheet, Switch, useStore } from './parts';

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const s = useStore(), q = s.set, [report, setReport] = useState(false);
  if (report) return <Report onClose={onClose} />;
  return (
    <Sheet title="Settings" onClose={onClose}>
      <label class="field">Volume<input type="range" min="0" max="1" step="0.05" value={q.volume} onInput={(e) => s.change({ volume: +e.currentTarget.value })} /></label>
      <label class="field">A phrase ends after<select value={q.pause} onChange={(e) => s.change({ pause: +e.currentTarget.value })}>
        {[[1, '1 second of quiet'], [1.6, '1½ seconds of quiet'], [2.5, '2½ seconds of quiet'], [4, '4 seconds of quiet']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <h3>Guessing the rhythm</h3>
      <div class="field">Shortest note<Pick label="Shortest note" value={q.finest} options={[[240, '8th'], [120, '16th'], [60, '32nd']]} set={(v) => s.change({ finest: v })} /></div>
      <Switch on={q.triplets} set={(v) => s.change({ triplets: v })}>Look for triplets</Switch>
      <Switch on={q.splitHeld} set={(v) => s.change({ splitHeld: v })}>Put held-down notes in their own voice</Switch>
      <h3>Selecting notes</h3>
      <Switch on={q.dragAll} set={(v) => s.change({ dragAll: v })}>Drag across more than one staff at once</Switch>
      <h3>Look</h3>
      <div class="field">Theme<Pick label="Theme" value={q.theme} options={[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]} set={(v) => s.change({ theme: v })} /></div>
      {s.cloud.me?.reports && <button class="btn" onClick={() => setReport(true)}><Bug />Report a problem</button>}
      <p class="soft">Sharp Composer. Piano sound: Salamander Grand Piano by Alexander Holm, CC BY 3.0. Notation: VexFlow. MP3: LAME.</p>
    </Sheet>
  );
}
