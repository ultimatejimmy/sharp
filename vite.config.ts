import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';

/** Gives the service worker the list of files that make the app work offline. */
const offline = (): Plugin => ({
  name: 'offline', apply: 'build',
  closeBundle() {
    const root = join(import.meta.dirname, 'docs');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const files = walk(root).filter((f) => !/sw\.js$|\.nojekyll$/.test(f)).sort();
    const hash = createHash('sha256');
    for (const f of files) hash.update(relative(root, f)).update(readFileSync(f));
    const list = ['./', ...files.map((f) => './' + relative(root, f).replaceAll('\\', '/'))];
    const sw = join(root, 'sw.js');
    writeFileSync(sw, readFileSync(sw, 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace("['__FILES__']", JSON.stringify(list)));
  },
});

export default defineConfig({
  base: './',
  plugins: [preact(), offline()],
  build: { outDir: 'docs', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
  test: { include: ['tests/**/*.test.ts'] },
} as never);
