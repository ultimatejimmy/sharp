import { Sheet, useStore } from './parts';
import { Library } from './Library';
import { Editor } from './Editor';

export function App() {
  const s = useStore(), b = s.brought;
  return (
    <>
      {s.score ? <Editor key={s.score.id} /> : <Library />}
      {b && <Sheet title={b.title ? 'Import finished' : 'That file didn’t open'} onClose={() => { s.brought = null; s.emit(); }} actions={<button class="btn main" onClick={() => { s.brought = null; s.emit(); }}>{b.title ? 'Show the score' : 'OK'}</button>}>
        {b.title ? <><p><strong>{b.title}</strong>, {b.measures} measures.</p>{b.notes.length ? <ul class="notes">{b.notes.map((x) => <li>{x}</li>)}</ul> : <p>Every measure added up.</p>}<p class="soft">Give it a listen to make sure it sounds right.</p></> : <p>{b.notes[0]}</p>}
      </Sheet>}
      <div class="toast" role="status" data-on={!!s.toast}>{s.toast}</div>
    </>
  );
}
