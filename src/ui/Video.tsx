import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { ExternalLink, Link, Pause, Play, Repeat, RotateCcw, RotateCw, X } from 'lucide-preact';
import { store } from '../store';
import { clock, mark, videoFrom, type Trouble } from '../video';
import { Sheet, useStore } from './parts';

const TROUBLE: Record<Trouble, string> = {
  blocked: 'The owner of this video only lets it play on YouTube. Try another upload of the same music.',
  gone: 'This video was removed or is private.',
  offline: 'Couldn’t reach YouTube. Check your internet.',
  other: 'YouTube couldn’t play this video here.',
};
/** Marks can be less than a second apart. */
const fine = (t: number) => clock(t) + '.' + (Math.round(t * 10) % 10);
const watchAt = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** YouTube next to the music. The buttons used all the time are the big ones. */
export function VideoPanel() {
  const s = useStore(), v = s.score!.video, [changing, setChanging] = useState(false);
  return <aside class="video" aria-label="YouTube video">{v && !changing ? <Player key={v.id} change={() => setChanging(true)} /> : <Choose cancel={v && (() => setChanging(false))} done={() => setChanging(false)} />}</aside>;
}

function Choose({ cancel, done }: { cancel?: () => void; done: () => void }) {
  const s = useStore(), [text, setText] = useState(''), [wrong, setWrong] = useState('');
  const use = (x: string) => {
    const got = videoFrom(x);
    if (got) { s.setVideo({ id: got.id }, got.t || undefined); return done(); }
    setWrong(!x.trim() ? 'Paste a YouTube link first.' : /amazon/i.test(x) ? 'Amazon Music only plays in its own app. Look for the same music on YouTube.' : 'That isn’t a link to a YouTube video.');
  };
  return (
    <form class="choose" onSubmit={(e) => { e.preventDefault(); use(text); }}>
      <div class="titled"><strong>Listen on YouTube</strong><button type="button" class="icon plain push" aria-label="Close video" onClick={cancel ?? (() => s.watchVideo(false))}><X /></button></div>
      <input type="text" inputMode="url" autocomplete="off" aria-label="YouTube link" placeholder="Paste a YouTube link" value={text} onInput={(e) => { const x = e.currentTarget.value; setText(x); setWrong(''); if (videoFrom(x) && x.length > 15 && (e as InputEvent).inputType === 'insertFromPaste') use(x); }} />
      {wrong && <p role="alert">{wrong}</p>}
      <button class="btn main">Use this video</button>
      <a class="btn" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(s.score!.title === 'Untitled' ? 'soundtrack' : s.score!.title)}`} target="_blank" rel="noreferrer"><ExternalLink />Find it on YouTube</a>
      <p class="soft">In the YouTube app, tap Share, then Copy link. If Sharp is installed on a tablet or phone, you can choose Sharp from the Share menu instead.</p>
    </form>
  );
}

function Player({ change }: { change: () => void }) {
  const s = useStore(), w = s.watch, v = s.score!.video!, box = useRef<HTMLDivElement>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => w.subscribe(() => bump(0)), []);
  useEffect(() => { void w.show(box.current!, v, s.startAt); s.startAt = undefined; return () => w.hide(); }, []);
  const both = v.a !== undefined && v.b !== undefined, by = s.set.jump, put = (k: 'a' | 'b') => s.setVideo(mark(v, k, w.time));
  return <>
    <div class="screen" ref={box} />
    <div class="plays">
      <button class="btn" aria-label={`Back ${by} seconds`} title="Go back a little (J)" onClick={() => w.jump(-by)}><RotateCcw />{by} s</button>
      <button class="btn main" aria-label={w.playing ? 'Pause video' : 'Play video'} title="Play or pause the video (K)" onClick={() => w.toggle()}>{w.playing ? <Pause /> : <Play />}</button>
      <button class="btn" aria-label={`Ahead ${by} seconds`} title="Go ahead a little (L)" onClick={() => w.jump(by)}>{by} s<RotateCw /></button>
    </div>
    <div class="rest">
      {w.trouble && <p role="alert">{TROUBLE[w.trouble]} {w.trouble !== 'offline' && <a href={watchAt(v.id)} target="_blank" rel="noreferrer">Open in YouTube</a>}</p>}
      <div class="time"><span>{clock(w.time)}</span><input type="range" aria-label="Place in the video" aria-valuetext={clock(w.time)} min="0" max={Math.max(1, Math.floor(w.length))} step="0.5" value={w.time} disabled={!w.length} onInput={(e) => w.seek(+e.currentTarget.value)} /><span>{w.length ? clock(w.length) : '–:––'}</span></div>
      <div class="marks" role="group" aria-label="Part to repeat">
        <button class="btn" title="Repeat from here" onClick={() => put('a')}><small>Start</small>{v.a === undefined ? 'Set' : fine(v.a)}</button>
        <button class="btn" title="Repeat up to here" onClick={() => put('b')}><small>End</small>{v.b === undefined ? 'Set' : fine(v.b)}</button>
        <button class="icon" aria-label="Repeat this part" title={both ? 'Repeat this part' : 'Set a start and an end first'} aria-pressed={!!v.loop} disabled={!both} onClick={() => s.setVideo({ ...v, loop: !v.loop })}><Repeat /></button>
        <button class="icon plain" aria-label="Clear start and end" disabled={v.a === undefined && v.b === undefined} onClick={() => s.setVideo({ id: v.id })}><X /></button>
      </div>
      <div class="marks">
        <select aria-label="Video speed" value={w.speed} onChange={(e) => w.setSpeed(+e.currentTarget.value)}>{[0.25, 0.5, 0.75, 1].map((x) => <option key={x} value={x}>{x === 1 ? 'Full speed' : `${x * 100}% speed`}</option>)}</select>
        <select aria-label="How far to go back" value={by} onChange={(e) => s.change({ jump: +e.currentTarget.value })}>{[2, 3, 5, 10].map((x) => <option key={x} value={x}>Skip {x} s</option>)}</select>
        <button class="icon plain" aria-label="Change video" title="Change video" onClick={() => { w.pause(); change(); }}><Link /></button>
      </div>
    </div>
  </>;
}

/** A video arrived from another app's Share menu. Which score is it for? */
export function SharedVideo() {
  const s = useStore(), x = s.shared!, last = s.scores.find((q) => q.id === s.set.last) ?? s.scores[0], rest = s.scores.filter((q) => q !== last), [other, setOther] = useState('');
  return (
    <Sheet title="Listen to this with…" onClose={() => { s.shared = null; s.emit(); }}>
      {x.title && <p class="soft">{x.title}</p>}
      {last && <button class="btn main" onClick={() => s.useShared(last)}>{last.title}</button>}
      {rest.length > 0 && <div class="titled adder"><select aria-label="Another score" value={other} onChange={(e) => setOther(e.currentTarget.value)}><option value="" disabled>Another score…</option>{rest.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}</select><button class="btn" disabled={!other} onClick={() => s.useShared(rest.find((q) => q.id === other)!)}>Open</button></div>}
      <button class={'btn' + (last ? '' : ' main')} onClick={() => s.useShared(null)}>New arrangement</button>
    </Sheet>
  );
}
export const videoKeys: Record<string, () => void> = { j: () => store.watch.jump(-store.set.jump), k: () => store.watch.toggle(), l: () => store.watch.jump(store.set.jump) };
