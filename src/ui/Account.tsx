import { useEffect, useRef, useState } from 'preact/hooks';
import { Cloud, CloudAlert, CloudCheck, CloudOff, Fingerprint, LogOut, RefreshCw, Trash2 } from 'lucide-preact';
import { type Account, call, type OldVersion, Said } from '../cloud';
import type { Score } from '../model';
import { store } from '../store';
import { fault } from '../trail';
import { aside, Sheet, useStore } from './parts';

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago` : new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const things = (n: number) => `${n} change${n === 1 ? '' : 's'}`;
/** One line on how things stand, for the library and the account. */
export function status(): string {
  const c = store.cloud, n = c.waiting;
  if (!c.me) return c.lastEmail ? (c.trouble && c.trouble !== 'You are signed out.' ? 'Offline. Changes are kept here and sync later.' : 'Signed out. Changes are only on this device.') : 'Scores are saved on this device only.';
  if (c.busy) return 'Syncing…';
  if (c.trouble) return `${c.trouble}${n ? ` ${things(n)} waiting.` : ''}`;
  return n ? `${things(n)} waiting to sync.` : `Everything is synced${c.synced ? `, ${ago(c.synced)}` : ''}.`;
}
export function AccountButton({ open }: { open: () => void }) {
  const c = useStore().cloud, Icon = !c.me ? (c.lastEmail ? CloudOff : Cloud) : c.trouble ? CloudAlert : c.waiting || c.busy ? Cloud : CloudCheck;
  return <button class="icon" aria-label={c.me ? 'Your account' : 'Sign in'} title={status()} onClick={open}><Icon /></button>;
}

/** Runs something that talks to the server, and shows what went wrong. */
function useAsk() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  /** have: the account has a passkey already. Android says no more than “unknown error” when asked for a second one. */
  const run = async (f: () => Promise<void>, refused = 'The passkey was not used.', have = false) => {
    if (busy) return; setBusy(true); setError(''); const began = performance.now();
    try { await f(); } catch (e) {
      const name = (e as Error).name, twice = name === 'InvalidStateError' || (have && name === 'UnknownError');
      if (!(e instanceof Said)) fault(`Passkey: ${name}: ${(e as Error).message} (after ${((performance.now() - began) / 1000).toFixed(1)} s, ${have ? 'has one' : 'has none'})`);
      setError(e instanceof Said ? e.message : name === 'NotAllowedError' || name === 'AbortError' ? refused : twice ? 'You already have a passkey for this account, so you don’t need another. It works on every device your password manager is on. To use it, sign out and choose “Sign in with a passkey”.' : `That didn’t work (${name}). Try again in a moment.`);
    }
    setBusy(false);
  };
  return { busy, error, run, note: error ? <p class="wrong" role="alert">{error}</p> : null };
}
const passkeys = typeof PublicKeyCredential !== 'undefined';
/** Whether a passkey has worked here before. Without one, asking only leads to a prompt for a USB key. */
const KNOWN = 'sharp-passkey';
const known = () => { try { return !!localStorage.getItem(KNOWN); } catch { return false; } };
const know = (yes: boolean) => { try { if (yes) localStorage.setItem(KNOWN, '1'); else localStorage.removeItem(KNOWN); } catch { /* private mode */ } };
const device = () => { const u = navigator.userAgent; return /Android/.test(u) ? 'Android' : /CrOS/.test(u) ? 'Chromebook' : /Windows/.test(u) ? 'Windows' : /iPhone|iPad/.test(u) ? 'iPhone or iPad' : /Mac/.test(u) ? 'Mac' : 'This device'; };
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function AccountSheet({ onClose }: { onClose: () => void }) { return useStore().cloud.me ? <Mine onClose={onClose} /> : <SignIn onClose={onClose} />; }

function SignIn({ onClose }: { onClose: () => void }) {
  const s = useStore(), { busy, note, run } = useAsk(), [email, setEmail] = useState(s.cloud.lastEmail), [ticket, setTicket] = useState(''), [open, setOpen] = useState(false), [code, setCode] = useState('');
  const enter = async (a: Account) => { s.say('You’re signed in.'); await s.cloud.welcome(a); void s.cloud.refresh().catch(() => {}); void navigator.storage?.persist?.(); };
  const withKey = () => run(async () => {
    const { startAuthentication } = await import('@simplewebauthn/browser'), q = await call('key/ask', {}) as { ticket: string; options: never };
    const response = await aside(() => startAuthentication({ optionsJSON: q.options }));
    try { const a = await call('key/enter', { ticket: q.ticket, response }) as Account; know(true); await enter(a); } catch (e) { if (e instanceof Said && e.status === 404) know(false); throw e; }
  }, 'No passkey was used. If you haven’t added one yet, sign in with an emailed code first.');
  if (ticket) return (
    <Sheet key="code" title="Check your email" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => enter(await call('enter', { ticket, code }) as Account)); }}>
        <p>{open ? <>A 6-digit code is on its way to <strong>{email}</strong>.</> : <>If <strong>{email}</strong> has been invited, a 6-digit code is on its way.</>} It can take a minute, and it may land in spam.</p>
        <label class="stack">Code<input class="code" autofocus inputMode="numeric" autocomplete="one-time-code" maxLength={9} value={code} onInput={(e) => setCode(e.currentTarget.value)} /></label>
        {note}
        <button class="btn main" disabled={busy || code.replace(/\D/g, '').length !== 6}>Sign in</button>
        <button type="button" class="btn" onClick={() => { setTicket(''); setCode(''); }}>Use another email or get a new code</button>
      </form>
    </Sheet>
  );
  return (
    <Sheet key="email" title="Sign in" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { const q = await call('code', { email }) as { ticket: string; open?: boolean }; setOpen(!!q.open); setTicket(q.ticket); }); }}>
        <p>Your scores are kept safe online and show up on all your devices. No password: we email you a code.</p>
        <label class="stack">Email<input type="email" required autocomplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
        {note}
        <button class="btn main" disabled={busy || !email.trim()}>Email me a code</button>
        {passkeys && (known() ? <button type="button" class="btn" disabled={busy} onClick={withKey}><Fingerprint />Use your passkey</button>
          : <p class="soft">After you sign in, you can add a passkey to skip the code next time. Already added one? <button type="button" class="text" disabled={busy} onClick={withKey}>Sign in with a passkey</button></p>)}
        <p class="soft">{s.scores.length > 0 && `The ${s.scores.length === 1 ? 'score' : `${s.scores.length} scores`} on this device will be added to your account. `}Under 13? Ask a parent to sign in with their email. <a href="./privacy.html" target="_blank" rel="noopener">What we keep</a></p>
      </form>
    </Sheet>
  );
}

function Mine({ onClose }: { onClose: () => void }) {
  const s = useStore(), c = s.cloud, me = c.me!, { busy, note, run } = useAsk(), [page, setPage] = useState<'main' | 'deleted' | 'leave' | 'erase'>('main'), [typed, setTyped] = useState('');
  useEffect(() => { void c.refresh().catch(() => {}); }, []);
  const addKey = () => run(async () => {
    const { startRegistration } = await import('@simplewebauthn/browser'), q = await call('key/new', {}) as { ticket: string; options: never };
    c.me = await call('key/add', { ticket: q.ticket, name: device(), response: await aside(() => startRegistration({ optionsJSON: q.options })) }) as Account; know(true); s.say('Next time you can sign in with this passkey.');
  }, 'No passkey was added. If you were asked for a USB key, this browser found no other place to keep one. Emailed codes still work.', me.passkeys.length > 0);
  const back = <button class="btn" onClick={() => setPage('main')}>Back</button>;
  if (page === 'deleted') return <Sheet key="deleted" title="Recently deleted" onClose={onClose} actions={back}><p class="soft">Deleted scores can be brought back for 30 days.</p><Versions empty="Nothing has been deleted in the last 30 days." revive={(_, data) => { s.revive(data); onClose(); }} /></Sheet>;
  if (page === 'leave') return (
    <Sheet key="leave" title="Sign out" onClose={onClose} actions={back}>
      <p>{c.waiting ? `${things(c.waiting)} haven’t synced yet. Keep the scores on this device, or sync first.` : 'Your scores stay safe in your account either way.'}</p>{note}
      <button class="btn main" disabled={busy} onClick={() => run(async () => { await c.leave(false); s.say('You’re signed out.'); onClose(); })}>Keep the scores on this device</button>
      <button class="btn danger" disabled={busy || c.waiting > 0} onClick={() => run(async () => { await c.leave(true); await s.wipe(); s.say('You’re signed out.'); onClose(); })}>Remove them from this device</button>
      {me.devices > 1 && <button class="btn" disabled={busy} onClick={() => run(async () => { c.me = await call('leave', { others: true }) as Account; s.say('Signed out everywhere else.'); setPage('main'); })}>Sign out everywhere else instead</button>}
    </Sheet>
  );
  if (page === 'erase') return (
    <Sheet key="erase" title="Delete your account?" onClose={onClose} actions={back}>
      <p>Everything in your account is deleted from our server: scores, older versions, playlists and passkeys. Scores on this device stay here. This can’t be undone.</p>
      <label class="stack">Type your email address to confirm<input type="email" autocomplete="off" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></label>{note}
      <button class="btn danger" disabled={busy || typed.trim().toLowerCase() !== me.email} onClick={() => run(async () => { await call('erase', { email: typed }); c.forget(); s.say('Your account is deleted.'); onClose(); })}>Delete my account</button>
    </Sheet>
  );
  return (
    <Sheet key="main" title="Your account" onClose={onClose}>
      <p><strong>{me.email}</strong><br /><span class="soft">{status()}</span></p>
      <div class="links"><button class="btn" disabled={c.busy} onClick={() => void c.sync()}><RefreshCw />Sync now</button><button class="btn" onClick={() => setPage('deleted')}><Trash2 />Recently deleted</button></div>
      {passkeys && <><h3>Passkeys</h3>
        <p class="soft">Sign in with your fingerprint, face or screen lock instead of an emailed code.</p>
        {me.passkeys.length > 0 && <ul class="things">{me.passkeys.map((k) => <li key={k.id}><span>{k.name}<small class="soft">Added {day(k.created)}</small></span><button class="icon plain" aria-label={`Remove the passkey ${k.name}`} disabled={busy} onClick={() => run(async () => { c.me = await call('key/remove', { id: k.id }) as Account; })}><Trash2 /></button></li>)}</ul>}
        <button class="btn" disabled={busy} onClick={addKey}><Fingerprint />Add a passkey</button></>}
      {note}
      <h3>Leaving</h3>
      <div class="links"><button class="btn" onClick={() => setPage('leave')}><LogOut />Sign out</button><button class="btn danger" onClick={() => setPage('erase')}>Delete account</button></div>
      <p class="soft"><a href="./privacy.html" target="_blank" rel="noopener">What we keep</a></p>
    </Sheet>
  );
}

function Versions({ id, empty, revive }: { id?: string; empty: string; revive: (v: OldVersion, data: unknown) => void }) {
  const [list, setList] = useState<OldVersion[] | null>(null), { busy, note, run } = useAsk(), c = useRef(store.cloud).current;
  useEffect(() => { void run(async () => { await c.sync(); setList(await c.versions(id)); }); }, []);
  return <>{note}{!list ? !note && <p>Looking…</p> : !list.length ? <p>{empty}</p> : <ul class="things">{list.map((v) => <li key={v.id + v.rev}><span>{v.title || 'Untitled'}<small class="soft">{id ? 'Saved' : 'Last changed'} {ago(v.at)}</small></span><button class="btn" disabled={busy} onClick={() => run(async () => revive(v, await c.version(v)))}>Bring back</button></li>)}</ul>}</>;
}
export const OldVersions = ({ score, onClose }: { score: Score; onClose: () => void }) => (
  <Sheet title={`Older versions of “${score.title}”`} onClose={onClose}>
    <p class="soft">An older version comes back as a separate score, so nothing you have now is lost.</p>
    <Versions id={score.id} empty="No older versions yet. They are kept for 30 days as you make changes." revive={(v, data) => { store.revive(data, new Date(v.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })); onClose(); }} />
  </Sheet>
);
