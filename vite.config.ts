import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';
import { about } from './scripts/about';

/** Gives the service worker the list of files that make the app work offline. */
const offline = (): Plugin => ({
  name: 'offline', apply: 'build',
  closeBundle() {
    const root = join(import.meta.dirname, 'docs');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const files = walk(root).filter((f) => !/sw\.js$|\.nojekyll$|_headers$|robots\.txt$|llms\.txt$|sitemap\.xml$/.test(f)).sort(), sounds = files.filter((f) => /[\\/]sounds[\\/]/.test(f));
    const hash = createHash('sha256');
    for (const f of files) hash.update(relative(root, f)).update(readFileSync(f));
    // Instruments other than the piano are kept once they have been used, not fetched up front.
    const paths = (l: string[]) => l.map((f) => './' + relative(root, f).replaceAll('\\', '/')), list = ['./', ...paths(files.filter((f) => !sounds.includes(f)))];
    const sw = join(root, 'sw.js');
    writeFileSync(sw, readFileSync(sw, 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace("['__FILES__']", JSON.stringify(list)).replace("['__SOUNDS__']", JSON.stringify(paths(sounds.filter((f) => f.endsWith('.snd'))))));
  },
});

export default defineConfig({
  base: './',
  plugins: [preact(), about(), offline()],
  build: { outDir: 'docs', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
  test: { include: ['tests/**/*.test.ts'] },
} as never);
