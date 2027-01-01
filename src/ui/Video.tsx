import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { ChevronDown, ChevronUp, Ellipsis, ExternalLink, Minus, Music, Pause, Play, Plus, Repeat, RotateCcw, RotateCw, Search, X } from 'lucide-preact';
import { ACCOUNTS, store } from '../store';
import { call, type Found } from '../cloud';
import { measureStarts } from '../model';
import { clock, mark, videoFrom, type Trouble } from '../video';
import { Sheet, useStore } from './parts';

const TROUBLE: Record<Trouble, string> = {
  blocked: 'The owner of this video only lets it play on YouTube. Try another upload of the same music.',
  gone: 'This video was removed or is private.',
  offline: 'Couldn’t reach YouTube. Check your internet. It may also be blocked on this device.',
  other: 'YouTube couldn’t play this video here.',
};
/** Marks can be less than a second apart. */
const fine = (t: number) => clock(t) + '.' + (Math.round(t * 10) % 10);
const watchAt = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** YouTube next to the music. The buttons used all the time are the big ones. */
export function VideoPanel() {
  const s = useStore(), v = s.score!.video, [changing, setChanging] = useState(false);
  const choosing = !v || changing;
  return <aside class={'video' + (choosing ? ' choosing' : s.folded ? ' folded' : '')} aria-label="YouTube video">{choosing ? <Choose cancel={v && (() => setChanging(false))} done={() => setChanging(false)} /> : <Player key={v.id} change={() => setChanging(true)} />}</aside>;
}

/** What to look for before anyone has typed: this piece. */
const guess = () => { const x = store.score!; return x.title === 'Untitled' ? '' : [x.title, x.head?.subtitle, x.composer].filter(Boolean).join(' '); };

/** One box for a search and for a link. Searching needs the server, and so an account. */
function Choose({ cancel, done }: { cancel?: () => void; done: () => void }) {
  const s = useStore(), can = !!s.cloud.me?.videos, [text, setText] = useState(can && !cancel ? guess : ''), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false), [found, setFound] = useState<Found[] | null>(null), turn = useRef(0);
  const take = (id: string, t?: number) => { s.folded = false; s.setVideo({ id }, t || undefined); done(); };
  const look = async (q: string) => {
    const mine = ++turn.current; setBusy(true); setWrong('');
    try { const r = await call('videos?q=' + encodeURIComponent(q)) as { items: Found[] }; if (mine === turn.current) setFound(r.items); }
    catch (e) { if (mine === turn.current) { setFound(null); setWrong((e as Error).message); } }
    if (mine === turn.current) setBusy(false);
  };
  const use = (x: string) => {
    const got = videoFrom(x);
    if (got) return take(got.id, got.t);
    if (!x.trim()) return setWrong(can ? 'Type what to look for first.' : 'Paste a YouTube link first.');
    if (/amazon\.|spotify\.|music\.apple/i.test(x)) return setWrong('That only plays in its own app. Look for the same music on YouTube.');
    if (/^https?:|^www\.|youtu\.?be/i.test(x.trim()) || !can) return setWrong('That isn’t a link to a YouTube video.');
    void look(x.trim());
  };
  // A score that already has a name is looked up right away.
  useEffect(() => { if (text) void look(text); return () => { turn.current++; }; }, []);
  return (
    <div class="choose">
      <div class="titled"><strong>Listen on YouTube</strong><button type="button" class="icon plain push" aria-label="Close video" onClick={cancel ?? (() => s.watchVideo(false))}><X /></button></div>
      <form class="finder" onSubmit={(e) => { e.preventDefault(); use(text); }}>
        <input type="text" inputMode={can ? 'search' : 'url'} enterkeyhint={can ? 'search' : 'go'} autocomplete="off" aria-label={can ? 'Search YouTube or paste a link' : 'YouTube link'} placeholder={can ? 'Search, or paste a link' : 'Paste a YouTube link'} value={text} onInput={(e) => { const x = e.currentTarget.value; setText(x); setWrong(''); if (videoFrom(x) && x.length > 15 && (e as InputEvent).inputType === 'insertFromPaste') use(x); }} />
        {can ? <button class="icon main" aria-label="Search" disabled={busy}><Search /></button> : <button class="btn main">Use this video</button>}
      </form>
      {wrong && <p role="alert">{wrong}</p>}
      {can ? <>
        {busy && <p class="soft" role="status">Searching…</p>}
        {!busy && found?.length === 0 && <p class="soft" role="status">Nothing found. Try the name of the movie and the composer.</p>}
        {!busy && !!found?.length && <ul class="found">{found.map((x) => <li key={x.id}><button onClick={() => take(x.id)}><img src={`https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`} alt="" width="112" height="63" loading="lazy" /><span><b>{x.title}</b><small>{x.channel} · {clock(x.seconds)}</small></span></button></li>)}</ul>}
        <p class="soft">Music from YouTube, with its strict filter on.</p>
      </> : <>
        <a class="btn" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(guess() || 'soundtrack')}`} target="_blank" rel="noreferrer"><ExternalLink />Find it on YouTube</a>
        <p class="soft">{ACCOUNTS && !s.cloud.me && 'Sign in on the first screen to search from here. '}In the YouTube app, tap Share, then Copy link. If Sharp is installed, you can choose Sharp from the Share menu instead.</p>
      </>}
    </div>
  );
}

function Player({ change }: { change: () => void }) {
  const s = useStore(), w = s.watch, v = s.score!.video!, box = useRef<HTMLDivElement>(null), [open, setOpen] = useState(false);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => w.subscribe(() => bump(0)), []);
  useEffect(() => { void w.show(box.current!, v, s.startAt); s.startAt = undefined; return () => w.hide(); }, []);
  const both = v.a !== undefined && v.b !== undefined, by = s.set.jump, put = (k: 'a' | 'b') => s.setVideo(mark(v, k, w.time)), { folded } = s, [lining, setLining] = useState<number | null>(null);
  // YouTube's player has to be in sight while it plays, so folding it away pauses it and playing brings it back.
  const fold = (on: boolean) => { if (on) w.pause(); s.folded = on; s.emit(); };
  return <>
    <div class="screen" ref={box} />
    <div class="plays">
      <button class="btn main" aria-label={w.playing ? 'Pause video' : 'Play video'} title="Play or pause the video (K)" onClick={() => { if (folded) fold(false); s.trail = false; w.toggle(); }}>{w.playing ? <Pause /> : <Play />}</button>
      <button class="btn" aria-label={`Back ${by} seconds`} title="Go back a little (J)" onClick={() => w.jump(-by)}><RotateCcw /><span>{folded ? '' : 'Back '}{by} s</span></button>
      {folded && <span class="at">{clock(w.time)}</span>}
      <div class="trio">
        {!folded && <button class="icon" aria-label={`Ahead ${by} seconds`} title="Go ahead a little (L)" onClick={() => w.jump(by)}><RotateCw /></button>}
        {!folded && <button class="icon extra" aria-label="More for the video" aria-expanded={open} aria-pressed={open || !!v.loop} onClick={() => setOpen(!open)}><Ellipsis /></button>}
        <button class="icon" aria-label={folded ? 'Show the video' : 'Fold the video away'} title={folded ? 'Show the video' : 'Pause and fold the video away'} onClick={() => fold(!folded)}>{folded ? <ChevronDown /> : <ChevronUp />}</button>
      </div>
    </div>
    {w.trouble && !folded && <p role="alert">{TROUBLE[w.trouble]} {w.trouble !== 'offline' && <a href={watchAt(v.id)} target="_blank" rel="noreferrer">Open in YouTube</a>} <button class="text" onClick={change}>Choose another</button></p>}
    {!folded && <div class={'rest' + (open ? ' open' : '') + (lining !== null ? ' lining' : '')}>
      <div class="time"><span>{clock(w.time)}</span><input type="range" aria-label="Place in the video" aria-valuetext={clock(w.time)} min="0" max={Math.max(1, Math.floor(w.length))} step="0.5" value={w.time} disabled={!w.length} onInput={(e) => w.seek(+e.currentTarget.value)} /><span>{w.length ? clock(w.length) : '–:––'}</span></div>
      {lining !== null ? <LineUp first={lining} done={() => setLining(null)} /> : <>
      <Both line={setLining} />
      <div class="marks part" role="group" aria-label="Part to repeat">
        <button class="btn" title="Repeat from here" onClick={() => put('a')}><small>Start</small>{v.a === undefined ? 'Set' : fine(v.a)}</button>
        <button class="btn" title="Repeat up to here" onClick={() => put('b')}><small>End</small>{v.b === undefined ? 'Set' : fine(v.b)}</button>
        {(v.a !== undefined || v.b !== undefined) && <>
        <button class="icon" aria-label="Repeat this part" title={both ? 'Repeat this part' : 'Set a start and an end first'} aria-pressed={!!v.loop} disabled={!both} onClick={() => s.setVideo({ ...v, loop: !v.loop })}><Repeat /></button>
        <button class="icon plain" aria-label="Clear start and end" onClick={() => s.setVideo({ id: v.id, ...(v.pins ? { pins: v.pins } : {}) })}><X /></button>
        </>}
      </div>
      <div class="marks">
        <select aria-label="Video speed" value={w.speed} onChange={(e) => w.setSpeed(+e.currentTarget.value)}>{[0.25, 0.5, 0.75, 1].map((x) => <option key={x} value={x}>{x === 1 ? 'Full speed' : `${x * 100}% speed`}</option>)}</select>
        <select aria-label="How far to go back" value={by} onChange={(e) => s.change({ jump: +e.currentTarget.value })}>{[2, 3, 5, 10].map((x) => <option key={x} value={x}>Skip {x} s</option>)}</select>
        <button class="btn more" aria-label="More for the video" aria-expanded={open} aria-pressed={open || !!v.loop} title="Repeat a part, or change the video" onClick={() => setOpen(!open)}>More</button>
      </div>
      <button class="btn change" onClick={() => { w.pause(); change(); }}><Search />Change video</button>
      </>}
    </div>}
  </>;
}

/** The same spot in the soundtrack and in the score, once it is known which spot is which. */
function Both({ line }: { line: (m: number) => void }) {
  const s = useStore(), here = s.here(s.spot).m, both = s.inVideo(s.spot) !== null, video = s.watch.playing && s.trail;
  // The music usually starts with the first notes.
  if (!both) return <div class="both"><button class="btn start" onClick={() => line(s.score!.events.length ? s.here(Math.min(...s.score!.events.map((e) => e.start))).m : 0)}><Music /><span>Line up with my score<small>Then hear the same spot in both</small></span></button></div>;
  return (
    <div class="both" role="group" aria-label="Hear the same spot in both">
      <div class="from"><strong>From measure {here + 1}</strong><button class="text" onClick={() => line(here)}>Fix timing</button></div>
      <div class="marks">
        <button class="btn" aria-pressed={video} onClick={() => s.hear(true)}>{video ? <Pause /> : <Play />}Soundtrack</button>
        <button class="btn" aria-pressed={s.playing} onClick={() => s.hear(false)}>{s.playing ? <Pause /> : <Play />}My version</button>
      </div>
    </div>
  );
}

/** Lines the video up with the score by ear: tap when a measure starts, then hear whether that was right. */
function LineUp({ first, done }: { first: number; done: () => void }) {
  const s = useStore(), w = s.watch, [m, setM] = useState(first), [at, setAt] = useState<number | null>(null), [going, setGoing] = useState(w.playing), here = s.here(s.spot).m, was = useRef(here), pinned = !!s.score!.video?.pins?.length, fresh = useRef(!pinned);
  // Tapping the music chooses the measure too.
  useEffect(() => { if (here !== was.current) { was.current = here; if (at === null) setM(here); } }, [here]);
  const begin = () => { const t = pinned ? s.inVideo(measureStarts(s.score!)[m]) : null; if (t !== null) s.playVideo(Math.max(0, t - 5)); else { s.trail = false; if (!w.playing) w.play(); } setGoing(true); };
  const now = (t: number) => { t = Math.max(0, t); s.lineUp(m, t); setAt(t); s.playVideo(t); };
  const close = () => { w.pause(); done(); };
  if (at !== null) return (
    <div class="lineup" role="group" aria-label="Line up with my score">
      <p role="status"><strong>Listen: does it start right at measure {m + 1}?</strong></p>
      <div class="marks"><button class="btn" onClick={() => now(at + 0.3)}>Too soon</button><button class="btn" onClick={() => now(at - 0.3)}>Too late</button></div>
      <button class="btn main" onClick={() => { close(); if (fresh.current) s.goTo(m); s.say('Lined up. Tap anywhere in the music, then choose Soundtrack or My version.'); }}>Yes, that’s it</button>
    </div>
  );
  return (
    <div class="lineup" role="group" aria-label="Line up with my score">
      <div class="which"><button class="icon" aria-label="Measure before" disabled={m === 0} onClick={() => setM(m - 1)}><Minus /></button><strong>Measure {m + 1}</strong><button class="icon" aria-label="Measure after" disabled={m + 1 >= s.score!.measures} onClick={() => setM(m + 1)}><Plus /></button></div>
      {going && w.playing ? <button class="btn main now" onClick={() => now(w.time)}>Tap when you hear measure {m + 1} start</button>
        : <button class="btn main now" onClick={begin}><Play />Play, then tap when measure {m + 1} starts</button>}
      <div class="from"><button class="text" onClick={close}>Cancel</button>{pinned && <button class="text" onClick={() => { const { pins: _, ...r } = s.score!.video!; s.setVideo(r); setM(first); }}>Start over</button>}</div>
    </div>
  );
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
