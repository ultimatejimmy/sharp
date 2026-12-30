import { useState } from 'preact/hooks';
import { CircleAlert, CircleCheck, ExternalLink, FileMusic } from 'lucide-preact';
import { partsOf } from '../model';
import { blankEnd, forSale, LIMIT, looksLikeNotice, missing, SITE, SONGS, trimEnd, type Missing } from '../publish';
import { download, safeName } from './files';
import { Pick, Sheet, Typed, useStore } from './parts';

const NAMES: Record<Missing, string> = { title: 'the title', composer: 'the composer', arranger: 'who arranged it', copyright: 'the copyright notice', notes: 'some notes' };
const listed = (l: string[]) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);

export function PublishSheet({ onClose }: { onClose: () => void }) {
  const s = useStore(), x = s.score!, h = x.head ?? {}, [own, setOwn] = useState(false), [busy, setBusy] = useState(false), [asked, setAsked] = useState(false), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const lacks = asked ? missing(x, own) : [], told = lacks.length ? { ok: false, text: `Add ${listed(lacks.map((k) => NAMES[k]))} first.` } : said;
  const blank = blankEnd(x), notice = h.copyright ?? '';
  const save = async () => {
    setAsked(true); if (missing(s.score!, own).length) return setSaid(null);
    setBusy(true); setSaid(null); s.halt();
    try {
      const { toPdf } = await import('../export/pdf'), file = await toPdf(forSale(s.score!));
      if (file.length > LIMIT) setSaid({ ok: false, text: 'This PDF is over 15 MB, which is more than ArrangeMe recommends.' });
      else setSaid({ ok: true, text: 'PDF saved. Look in your downloads, check every page, then upload it on ArrangeMe.' });
      download(safeName(s.score!.title) + '.pdf', file as BlobPart, 'application/pdf');
    } catch { setSaid({ ok: false, text: 'Sharp couldn’t make the PDF. Close other apps and try again.' }); }
    setBusy(false);
  };
  return (
    <Sheet title="Get ready to publish" onClose={onClose}>
      <p class="soft">ArrangeMe, run by Hal Leonard, licenses and sells arrangements. Sharp isn’t connected to it, so you upload the PDF there yourself.</p>
      <div class="whose"><Pick label="Whose music is it?" wide value={own ? 'own' : 'song'} options={[['song', 'Someone else’s song'], ['own', 'My own or public domain']]} set={(v) => { setOwn(v === 'own'); setSaid(null); setAsked(false); }} /></div>
      <p class="caution"><CircleAlert /><span><strong>The seller must be an adult.</strong> ArrangeMe doesn’t let anyone under the age of majority use it, or let someone else sign them up. Ask ArrangeMe before selling a younger person’s arrangement.</span></p>
      {!own && <section class="step">
        <h3>1. Find the song</h3>
        <p>Search for it on ArrangeMe. If it isn’t there, it can’t be sold. Check the writers too: choosing the wrong song gets the arrangement taken down.</p>
        <a class="btn" href={SONGS} target="_blank" rel="noreferrer"><ExternalLink />Search songs on ArrangeMe</a>
      </section>}
      <section class="step">
        <h3>{own ? 1 : 2}. Fill in the page</h3>
        <label class="stack">Title<Typed value={x.title === 'Untitled' ? '' : x.title} maxLength={200} save={(t) => s.retitle({ title: t.trim() || 'Untitled' })} /></label>
        <label class="stack">Composer<Typed value={x.composer} maxLength={200} save={(t) => s.retitle({ composer: t.trim() })} /></label>
        <label class="stack">Arranged by<Typed value={h.arranger ?? ''} maxLength={200} save={(arranger) => s.heading({ arranger })} /></label>
        <label class="stack">{own ? 'Copyright (if it’s yours)' : 'Copyright notice'}<Typed area rows={4} maxLength={2000} value={notice} save={(copyright) => s.heading({ copyright })} /></label>
        {!own && <p class="soft">Copy the whole notice from the song’s page on ArrangeMe and paste it here without changing it. It goes at the bottom of page 1.</p>}
        {!own && notice && !looksLikeNotice(notice) && <p class="caution"><CircleAlert /><span>This doesn’t look like a full notice. They usually have © and a year.</span></p>}
      </section>
      {blank > 0 && <p class="caution"><CircleAlert /><span>{blank === 1 ? 'The last measure is empty.' : `The last ${blank} measures are empty.`}</span><button class="btn" onClick={() => s.commit(trimEnd(s.score!))}>Remove</button></p>}
      <section class="step">
        <h3>{own ? 2 : 3}. Save and upload</h3>
        {partsOf(x).length > 1 && <p>This PDF is the full score. For separate parts, go back to Print or export and choose each instrument under Include.</p>}
        <button class="btn main" disabled={busy} onClick={save}><FileMusic />{busy ? 'Making the PDF…' : 'Save the PDF'}</button>
        {told && <p class={told.ok ? 'caution fine-now' : 'caution'} role={told.ok ? 'status' : 'alert'}>{told.ok ? <CircleCheck /> : <CircleAlert />}<span>{told.text}</span></p>}
        <a class="btn" href={SITE} target="_blank" rel="noreferrer"><ExternalLink />Open ArrangeMe</a>
      </section>
      {!own && <p class="soft">For someone else’s song, ArrangeMe pays the arranger 10% of each sale, the song’s publisher controls the arrangement, and it can only be sold through ArrangeMe. Medleys need its paid Pro account. Its rules can change, so read them before you upload.</p>}
    </Sheet>
  );
}
