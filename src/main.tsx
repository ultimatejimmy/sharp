import { render } from 'preact';
import '@fontsource/fredoka/latin-600.css';
import './ui/style.css';
import { App } from './ui/App';
import { loadFonts } from './render';
import { store } from './store';

const root = document.getElementById('root')!;
void loadFonts().then(() => {
  document.getElementById('about')?.remove(); // what index.html says to readers that don't run the app
  render(<App />, root);
  void store.init();
});
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* still works online */ }); });
