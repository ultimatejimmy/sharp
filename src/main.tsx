import { render } from 'preact';
import '@fontsource/fredoka/latin-600.css';
import './ui/style.css';
import { App } from './ui/App';
import { loadFonts } from './render';
import { store } from './store';
import { watch } from './trail';
import { videoFrom } from './video';

watch();
const root = document.getElementById('root')!;
void loadFonts().then(() => {
  document.getElementById('about')?.remove(); // what index.html says to readers that don't run the app
  render(<App />, root);
  // Sent here from the Share menu of the YouTube app.
  const sent = new URLSearchParams(location.search), video = ['url', 'text', 'title'].some((k) => sent.has(k)) && videoFrom([sent.get('url'), sent.get('text'), sent.get('title')].filter(Boolean).join(' '));
  if (sent.size) history.replaceState(null, '', location.pathname);
  if (video) store.shared = { ...video, title: (sent.get('title') || (sent.get('text') ?? '').replace(/https?:\/\/\S+/g, '')).replace(/^watch\s+["“](.*)["”] on youtube.*$/i, '$1').replace(/\s+/g, ' ').trim().slice(0, 120) };
  void store.init();
});
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* still works online */ }); });
