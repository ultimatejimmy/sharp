import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ArrowDownUp, Download, Ellipsis, FileInput, FolderOpen, ListMusic, Plus, Search, Settings, Star, X } from 'lucide-preact';
import { freshPart, partName, partsOf, tidyHead, type Score } from '../model';
import { allTags, finds, fold, hasTag, minutes, seconds, shelf, sorted, SORTS, type SortKey } from '../library';
import { InstrumentOptions } from './Instruments';
import { ACCOUNTS, store } from '../store';
import { AccountButton, AccountSheet, status } from './Account';
import { Playlists } from './Playlists';
import { ScoreSheet, TagsSheet } from './ScoreSheet';
import { KeySelect, Mark, Pick, Sheet, TempoField, TimeSelect, useStore } from './parts';
import { download } from './files';
import { Report } from './Report';
import { SettingsSheet } from './SettingsSheet';

export const about = (x: Score) => [x.head?.subtitle, x.composer, partsOf(x).length > 1 ? `${partsOf(x).length} instruments` : x.parts && partName(x, 0), `${x.measures} measures`].filter(Boolean).join(' · ');
export const SearchBox = ({ value, set }: { value: string; set: (v: string) => void }) => (
  <div class="search"><Search /><input type="search" enterkeyhint="search" aria-label="Search scores" placeholder="Search title, composer, tag…" value={value} onInput={(e) => set(e.currentTarget.value)} />
    {value && <button class="icon plain" aria-label="Clear the search" onClick={() => set('')}><X /></button>}</div>
);

export function Library() {
  const s = useStore(), v = s.shelf, sort = s.set.sort;
  const [making, setMaking] = useState(false), [report, setReport] = useState(false), [settings, setSettings] = useState(false), [chosen, setChosen] = useState<string | null>(null), [tagging, setTagging] = useState(false), [account, setAccount] = useState(false);
  const file = useRef<HTMLInputElement>(null), pdf = useRef<HTMLInputElement>(null);
  const load = (e: { currentTarget: HTMLInputElement }) => { const f = e.currentTarget.files?.[0]; if (f) void s.bring(f); e.currentTarget.value = ''; };
  const show = (p: Partial<typeof v>) => { s.shelf = { ...v, ...p }; s.emit(); };
  useLayoutEffect(() => {
    // Left over from before the page was reloaded: Back should not have to be pressed twice.
    if (history.state && !(history.state.list && s.shelf.list)) history.replaceState(null, '');
    const back = () => { s.shelf = { ...s.shelf, list: null }; s.emit(); };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const tags = allTags(s.scores), picked = v.tags.filter((t) => tags.some(([x]) => fold(x) === fold(t))), starred = s.scores.some((x) => x.star), star = v.star && starred;
  const many = s.scores.length > 1, lists = many || s.lists.length > 0, found = sorted(s.scores.filter((x) => (!many || finds(x, v.find)) && (!star || x.star) && picked.every((t) => hasTag(x, t))), sort);
  const [, down, up] = SORTS[sort.by], score = s.scores.find((x) => x.id === chosen);
  const list = s.lists.find((l) => l.id === v.list);
  return (
    <div class="library">
      <header><div class="brand"><Mark /><span>sharp <span class="soft">composer</span></span></div>
        {ACCOUNTS && <AccountButton open={() => setAccount(true)} />}
        <button class="icon" aria-label="Settings" onClick={() => setSettings(true)}><Settings /></button></header>
      {/* Nothing until the scores are in, or the buttons would jump under a quick finger. */}
      {s.loaded && <main>
        {!list && <>
          {!s.scores.length ? (
            <div class="hero"><h1>Play it. See it written down.</h1>
              <p>Listen to a bit of the soundtrack, play it on your keyboard, and Sharp works out the notes and the rhythm.</p>
              <button onClick={() => setMaking(true)}>Start an arrangement</button></div>
          ) : <button class="btn main" onClick={() => setMaking(true)}><Plus />New arrangement</button>}
          <button class="btn import" onClick={() => pdf.current!.click()}><FileInput />Import a PDF from Flat or MuseScore</button>
          {lists && <Pick label="Show" wide value={v.tab} options={[['scores', 'Scores'], ['lists', <><ListMusic />Playlists</>]]} set={(tab) => show({ tab })} />}
        </>}
        {lists && (v.tab === 'lists' || list) ? <Playlists /> : s.scores.length > 0 && <>
          {many && <>
            <SearchBox value={v.find} set={(find) => show({ find })} />
            <div class="sorting"><label>Sort by <select value={sort.by} onChange={(e) => s.change({ sort: { by: e.currentTarget.value as SortKey, flip: false } })}>{Object.entries(SORTS).map(([k, [name]]) => <option key={k} value={k}>{name}</option>)}</select></label>
              <button class="btn" aria-label={`${sort.flip ? up : down}. Turn the order around`} onClick={() => s.change({ sort: { ...sort, flip: !sort.flip } })}><ArrowDownUp />{sort.flip ? up : down}</button></div>
          </>}
          {many && (starred || tags.length > 0) && <div class="fills" role="group" aria-label="Show only">
            {starred && <button class="chip" aria-pressed={star} onClick={() => show({ star: !star })}><Star />Favorites</button>}
            {tags.map(([t, n]) => { const on = picked.some((x) => fold(x) === fold(t)); return <button class="chip" key={t} aria-pressed={on} onClick={() => show({ tags: on ? picked.filter((x) => fold(x) !== fold(t)) : [...picked, t] })}>{t}<small>{n}</small></button>; })}
            {tags.length > 0 && <button class="chip quiet" onClick={() => setTagging(true)}>Edit tags</button>}
          </div>}
          {found.length ? <ul class="card scores">
            {found.flatMap((x, i) => { const head = shelf(x, sort.by); return [
              head && (!i || shelf(found[i - 1], sort.by) !== head) && <li class="shelf" key={'h' + x.id}><h2>{head}</h2></li>,
              <li key={x.id} class={x.id === s.set.last ? 'last' : ''}>
                <button class="open" onClick={() => s.open(x)}><strong>{x.title || 'Untitled'}{x.id === s.set.last && many && <em>Last opened</em>}</strong>
                  <span>{[about(x), sort.by === 'length' && x.events.length && minutes(seconds(x)), sort.by === 'tempo' && `♩ = ${x.tempos[0].bpm}`, new Date(sort.by === 'added' ? x.created : x.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · ')}</span>
                  {x.tags && <span class="tags">{x.tags.map((t) => <i key={t}>{t}</i>)}</span>}</button>
                <button class="icon plain star" aria-label={`Favorite: ${x.title}`} aria-pressed={!!x.star} onClick={() => s.label(x, { tags: x.tags, star: !x.star })}><Star /></button>
                <button class="icon plain" aria-label={`Tags, playlists and more for ${x.title}`} onClick={() => setChosen(x.id)}><Ellipsis /></button>
              </li>]; })}
          </ul> : <div class="card none"><p>{v.find ? `No scores match “${v.find}”${star || picked.length ? ' with these filters' : ''}.` : 'No scores have all of these.'}</p><button class="btn" onClick={() => show({ find: '', star: false, tags: [] })}>Show all scores</button></div>}
        </>}
        {!list && <>
          <div class="links">
            <button class="btn" disabled={!s.scores.length} onClick={() => { s.change({ backedUp: Date.now() }); download(`sharp-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'sharp', scores: s.scores, playlists: s.lists }), 'application/json'); }}><Download />Back up all</button>
            <button class="btn" onClick={() => file.current!.click()}><FolderOpen />Open a file</button>
          </div>
          {ACCOUNTS ? <p class="fine">{status()} {!s.cloud.me && !s.cloud.trouble && <button class="text" onClick={() => setAccount(true)}>Sign in to back them up and sync</button>}</p>
            : <p class="fine">Scores are saved on this device only. To move them to another one, back up all and open that file there. Tags and playlists go along.</p>}
          <p class="fine">{s.scores.length > 0 && (!s.set.backedUp ? 'You haven’t saved a backup file yet. ' : Date.now() - s.set.backedUp > 30 * 864e5 ? 'Your last backup file is over a month old. ' : `Last backup file: ${new Date(s.set.backedUp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. `)}You can also open MusicXML and MIDI files.</p>
          <p class="fine"><a href="./features.html" target="_blank" rel="noopener">What Sharp can do</a>{s.cloud.reports && <> · <button class="text" onClick={() => setReport(true)}>Report a problem</button></>}</p>
        </>}
        {/* No filter on the second one: Android greys out files whose type it doesn't know. */}
        <input ref={pdf} type="file" accept=".pdf,application/pdf" hidden onChange={load} />
        <input ref={file} type="file" hidden onChange={load} />
      </main>}
      {making && <NewScore onClose={() => setMaking(false)} />}
      {report && <Report onClose={() => setReport(false)} />}
      {settings && <SettingsSheet onClose={() => setSettings(false)} />}
      {account && <AccountSheet onClose={() => setAccount(false)} />}
      {tagging && <TagsSheet onClose={() => setTagging(false)} />}
      {score && <ScoreSheet key={score.id} score={score} onClose={() => setChosen(null)} />}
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
    store.create({ title: title.trim() || 'Untitled', composer: composer.trim(), head: tidyHead({ arranger }), num, den, fifths, bpm, parts: [freshPart(inst)] });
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
