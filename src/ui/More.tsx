import type { ComponentChildren } from 'preact';
import { Bug, Cable, ClipboardPaste, Copy, Gauge, Layers, Music4, Redo2, Settings, Share, TvMinimalPlay, ZoomIn, ZoomOut } from 'lucide-preact';
import { partName, partsOf } from '../model';
import type { Tab } from '../store';
import { connectKeyboard, MIDI_TEXT } from './Dock';
import { keysFor, Sheet, useStore } from './parts';

export const SPEEDS = [50, 60, 75, 90, 100, 125];
/** On a phone, everything that is not needed all the time, with its name written out. */
export function More({ onClose, open }: { onClose: () => void; open: (p: 'share' | 'settings' | 'parts' | 'report') => void }) {
  const s = useStore(), h = s.here(), parts = partsOf(s.score!);
  const go = (f: () => void) => () => { onClose(); f(); };
  const tile = (icon: ComponentChildren, name: string, f: () => void, off = false) => <button class="btn" disabled={off} onClick={go(f)}>{icon}{name}</button>;
  const fact = (tab: Tab, name: string, text: string) => <button class="btn" aria-label={`${name}: ${text}`} onClick={go(() => s.openTab(tab))}><small>{name}</small>{text}</button>;
  const row = (icon: ComponentChildren, name: string, f: () => void, now = '') => <button class="item" onClick={go(f)}>{icon}<span>{name}</span><em>{now}</em></button>;
  return (
    <Sheet title="More" onClose={onClose}>
      <div class="morelist">
        <div class="tiles">
          {tile(<Redo2 />, 'Redo', () => s.redo(), !s.canRedo)}{tile(<Copy />, 'Copy', () => s.copy())}{tile(<ClipboardPaste />, 'Paste', () => s.paste())}{tile(<Music4 />, 'Symbols', () => s.openSymbols())}
          {fact('key', 'Key', keysFor(h.fifths).find(([k]) => k === h.fifths)![1].split(' / ')[0].replace(' major', ''))}{fact('time', 'Time', `${h.time.num}/${h.time.den}`)}{fact('tempo', 'Tempo', String(h.bpm))}{fact('measure', 'Measure', `${h.m + 1} of ${s.score!.measures}`)}
        </div>
        {row(<TvMinimalPlay />, 'YouTube video', () => s.watchVideo(!s.set.watching), s.set.watching ? 'Open' : '')}
        {row(<Layers />, 'Instruments', () => open('parts'), parts.length > 1 ? `${parts.length}` : partName(s.score!, 0))}
        <label class="item"><Gauge /><span>Playback speed</span><select value={Math.round(s.speed * 100)} onChange={(e) => s.setSpeed(+e.currentTarget.value / 100)}>{SPEEDS.map((x) => <option key={x} value={x}>{x}%</option>)}</select></label>
        <div class="item"><ZoomIn /><span>Music size</span><button class="icon" aria-label="Smaller music" disabled={s.set.zoom <= 0.6} onClick={() => s.setZoom(s.set.zoom - 0.15)}><ZoomOut /></button><button class="icon" aria-label="Bigger music" disabled={s.set.zoom >= 2.2} onClick={() => s.setZoom(s.set.zoom + 0.15)}><ZoomIn /></button></div>
        {row(<Cable />, 'MIDI keyboard', () => connectKeyboard(), MIDI_TEXT[s.midi])}
        {row(<Share />, 'Print or export', () => open('share'))}
        {row(<Settings />, 'Settings', () => open('settings'))}
        {s.cloud.me?.reports && row(<Bug />, 'Report a problem', () => open('report'))}
      </div>
    </Sheet>
  );
}
