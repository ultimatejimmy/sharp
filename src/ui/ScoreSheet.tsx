import { useState } from 'preact/hooks';
import { Copy, History, Plus, Trash2 } from 'lucide-preact';
import type { Score } from '../model';
import { allTags, hasTag, withTag } from '../library';
import { OldVersions } from './Account';
import { Sheet, Switch, useStore } from './parts';

/** A box for one new name, with its button. */
export function NameBox({ label, button, hint, max, add }: { label: string; button: string; hint?: string; max: number; add: (name: string) => void }) {
  const [text, setText] = useState('');
  return <form class="namebox" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { add(text.trim()); setText(''); } }}><input aria-label={label} placeholder={hint ?? label} maxLength={max} value={text} onInput={(e) => setText(e.currentTarget.value)} /><button class="btn" disabled={!text.trim()}><Plus />{button}</button></form>;
}

/** Everything to do with one score besides its music. */
export function ScoreSheet({ score, onClose }: { score: Score; onClose: () => void }) {
  const s = useStore(), tags = allTags(s.scores), [sure, setSure] = useState(false), [older, setOlder] = useState(false), safe = s.cloud.knows(score.id);
  if (older) return <OldVersions score={score} onClose={onClose} />;
  const tag = (t: string, on: boolean) => s.label(score, { star: score.star, tags: withTag(score, t, on) });
  if (sure) return <Sheet key="sure" title={`Delete “${score.title}”?`} onClose={onClose} actions={<><button class="btn" onClick={() => setSure(false)}>Keep it</button><button class="btn danger" onClick={() => { onClose(); s.remove(score); }}>Delete</button></>}><p>{safe ? 'You can bring it back for 30 days, from Recently deleted in your account.' : 'This can’t be undone.'}</p></Sheet>;
  return (
    <Sheet key="more" title={score.title} onClose={onClose} actions={<button class="btn main" onClick={(e) => e.currentTarget.closest('dialog')!.close()}>Done</button>}>
      <h3>Tags</h3>
      {tags.length > 0 ? <div class="fills" role="group" aria-label="Tags">{tags.map(([t]) => <button type="button" class="chip" key={t} aria-pressed={hasTag(score, t)} onClick={() => tag(t, !hasTag(score, t))}>{t}</button>)}</div> : <p class="soft">Tags group scores any way you like: Star Wars, Piano solo, Needs work…</p>}
      <NameBox label="New tag" button="Add tag" max={40} add={(t) => tag(t, true)} />
      <h3>Playlists</h3>
      {s.lists.map((l) => { const on = l.scores.includes(score.id); return <Switch key={l.id} on={on} set={() => s.editList(l.id, { scores: on ? l.scores.filter((x) => x !== score.id) : [...l.scores, score.id] })}>{l.name}</Switch>; })}
      <NameBox label="New playlist" button="Create" hint="New playlist with this score" max={80} add={(name) => s.addList(name, [score.id])} />
      <h3>Score</h3>
      <div class="links"><button class="btn" onClick={() => { onClose(); s.duplicate(score); }}><Copy />Duplicate</button>{safe && <button class="btn" onClick={() => setOlder(true)}><History />Older versions</button>}<button class="btn danger" onClick={() => setSure(true)}><Trash2 />Delete</button></div>
    </Sheet>
  );
}

/** Rename tags or take them off every score. */
export function TagsSheet({ onClose }: { onClose: () => void }) {
  const s = useStore(), tags = allTags(s.scores);
  return (
    <Sheet title="Edit tags" onClose={onClose} actions={<button class="btn main" onClick={(e) => e.currentTarget.closest('dialog')!.close()}>Done</button>}>
      <p class="soft">Type a new name to rename a tag on every score. Give two tags the same name to join them. Removing a tag never removes scores.</p>
      {tags.map(([t, n]) => <div class="namebox" key={t}><input aria-label={`Name of the tag ${t}`} maxLength={40} defaultValue={t} onChange={(e) => { const name = e.currentTarget.value.replace(/\s+/g, ' ').trim(); if (name && name !== t) s.retag(t, name); else e.currentTarget.value = t; }} /><small class="soft">{n} score{n === 1 ? '' : 's'}</small><button class="icon plain" aria-label={`Remove the tag ${t}`} onClick={() => s.retag(t, null)}><Trash2 /></button></div>)}
      {!tags.length && <p>No tags left.</p>}
    </Sheet>
  );
}
