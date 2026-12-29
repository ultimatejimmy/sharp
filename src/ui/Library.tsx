import { useRef, useState } from 'preact/hooks';
import { Copy, Download, FileInput, FolderOpen, Plus, Settings, Trash2 } from 'lucide-preact';
import { partName, partsOf, tidyHead, type Score } from '../model';
import { InstrumentOptions } from './Instruments';
import { instrument } from '../instruments';
import { store } from '../store';
import { KeySelect, Mark, Sheet, TempoField, TimeSelect, useStore } from './parts';
import { download } from './files';
import { SettingsSheet } from './SettingsSheet';

export function Library() {
  const s = useStore();
  const [making, setMaking] = useState(false), [settings, setSettings] = useState(false), [doomed, setDoomed] = useState<Score | null>(null);
  const file = useRef<HTMLInputElement>(null), pdf = useRef<HTMLInputElement>(null);
  const load = (e: { currentTarget: HTMLInputElement }) => { const f = e.currentTarget.files?.[0]; if (f) void s.bring(f); e.currentTarget.value = ''; };
  return (
    <div class="library">
      <header><div class="brand"><Mark />sharp</div>
        <button class="icon" aria-label="Settings" onClick={() => setSettings(true)}><Settings /></button></header>
      {/* Nothing until the scores are in, or the buttons would jump under a quick finger. */}
      {s.loaded && <main>
        {!s.scores.length ? (
          <div class="hero"><h1>Play it. See it written down.</h1>
            <p>Listen to a bit of the soundtrack, play it on your keyboard, and Sharp works out the notes and the rhythm.</p>
            <button onClick={() => setMaking(true)}>Start an arrangement</button></div>
        ) : <button class="btn main" onClick={() => setMaking(true)}><Plus />New arrangement</button>}
        <button class="btn import" onClick={() => pdf.current!.click()}><FileInput />Import a PDF from Flat or MuseScore</button>
        {s.scores.length > 0 && <ul class="card scores">
          {s.scores.map((x) => <li key={x.id} class={x.id === s.set.last ? 'last' : ''}>
            <button class="open" onClick={() => s.open(x)}><strong>{x.title || 'Untitled'}{x.id === s.set.last && s.scores.length > 1 && <em>Last opened</em>}</strong><span>{[x.composer, partsOf(x).length > 1 ? `${partsOf(x).length} instruments` : x.parts && partName(x, 0), `${x.measures} measures`, new Date(x.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · ')}</span></button>
            <button class="icon plain" aria-label={`Duplicate ${x.title}`} onClick={() => s.duplicate(x)}><Copy /></button>
            <button class="icon plain" aria-label={`Delete ${x.title}`} onClick={() => setDoomed(x)}><Trash2 /></button>
          </li>)}
        </ul>}
        <div class="links">
          <button class="btn" disabled={!s.scores.length} onClick={() => download(`sharp-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'sharp', scores: s.scores }), 'application/json')}><Download />Back up all</button>
          <button class="btn" onClick={() => file.current!.click()}><FolderOpen />Open a file</button>
        </div>
        {/* No filter on the second one: Android greys out files whose type it doesn't know. */}
        <input ref={pdf} type="file" accept=".pdf,application/pdf" hidden onChange={load} />
        <input ref={file} type="file" hidden onChange={load} />
        <p class="fine">Scores are saved on this device only. To move them to another one, back up all and open that file there. You can also open MusicXML and MIDI files.</p>
      </main>}
      {making && <NewScore onClose={() => setMaking(false)} />}
      {settings && <SettingsSheet onClose={() => setSettings(false)} />}
      {doomed && <Sheet title={`Delete “${doomed.title}”?`} onClose={() => setDoomed(null)} actions={<><button class="btn" onClick={() => setDoomed(null)}>Keep it</button><button class="btn danger" onClick={() => { s.remove(doomed); setDoomed(null); }}>Delete</button></>}><p>This can't be undone.</p></Sheet>}
    </div>
  );
}

function NewScore({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState(''), [composer, setComposer] = useState(''), [arranger, setArranger] = useState('');
  const [time, setTime] = useState('4/4'), [fifths, setFifths] = useState(0), [bpm, setBpm] = useState(100), [inst, setInst] = useState('piano');
  const go = (e: Event) => {
    e.preventDefault();
    const [num, den] = time.split('/').map(Number);
    void store.connect();
    store.create({ title: title.trim() || 'Untitled', composer: composer.trim(), head: tidyHead({ arranger }), num, den, fifths, bpm, parts: [{ inst, ...(instrument(inst).strings ? { tab: true } : {}) }] });
  };
  return (
    <Sheet title="New arrangement" onClose={onClose}>
      <form onSubmit={go}>
        <label class="stack">Title<input autofocus value={title} onInput={(e) => setTitle(e.currentTarget.value)} placeholder="Untitled" /></label>
        <label class="stack">Composer<input value={composer} onInput={(e) => setComposer(e.currentTarget.value)} /></label>
        <label class="stack">Arranged by<input value={arranger} onInput={(e) => setArranger(e.currentTarget.value)} /></label>
        <label class="field">Instrument<select aria-label="Instrument" value={inst} onChange={(e) => setInst(e.currentTarget.value)}><InstrumentOptions /></select></label>
        <TempoField value={bpm} set={setBpm} />
        <TimeSelect value={time} set={setTime} />
        <KeySelect value={fifths} set={setFifths} />
        <p class="soft">You can change any of these later, and add more instruments.</p>
        <button class="btn main">Start</button>
      </form>
    </Sheet>
  );
}
