import { expect, test } from 'vitest';
import { features, html, SUMMARY } from '../scripts/about';
import { INSTRUMENTS } from '../src/instruments';

test('the description for readers that don’t run the app is complete', () => {
  const text = features();
  expect(text).not.toMatch(/\{\{|undefined/);
  for (const x of INSTRUMENTS) expect(text).toContain(x.name);
  expect(SUMMARY.length).toBeLessThan(160);
});
test('it becomes a proper page', () => {
  expect(html('# A & B\n\nSee https://a.b/c, now.\n\n- **One:** x\n- [two](https://d.e/)')).toBe(
    '<h1>A &amp; B</h1>\n<p>See <a href="https://a.b/c">https://a.b/c</a>, now.</p>\n<ul><li><strong>One:</strong> x</li><li><a href="https://d.e/">two</a></li></ul>');
  expect(html(features())).not.toMatch(/\*\*|\]\(/);
});
