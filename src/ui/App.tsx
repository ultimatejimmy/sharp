import { useStore } from './parts';
import { Library } from './Library';
import { Editor } from './Editor';

export function App() {
  const s = useStore();
  return (
    <>
      {s.score ? <Editor key={s.score.id} /> : <Library />}
      <div class="toast" role="status" data-on={!!s.toast}>{s.toast}</div>
    </>
  );
}
