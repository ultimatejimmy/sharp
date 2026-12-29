import { expect, it } from 'vitest';
import { paging } from '../src/export/pdf';

const plan = (n: number, h = 100, gap = 20, first = 500, later = 600) => paging(Array(n).fill(h), Array(n).fill(gap), first, later).map((p) => p.to - p.from);
it('fills pages evenly and never uses more than it needs', () => {
  expect(plan(3)).toEqual([3]);
  expect(plan(4)).toEqual([4]);
  expect(plan(9)).toEqual([4, 5]);
  // Six would leave the last page with two lines if the first ones were simply filled up.
  const p = plan(11); expect(p.length).toBe(3); expect(p.reduce((a, b) => a + b)).toBe(11); expect(Math.min(...p)).toBeGreaterThan(2);
});
it('a line too tall for any page still gets one', () => { expect(plan(3, 900)).toEqual([1, 1, 1]); });
it('nothing to print is no trouble', () => { expect(paging([], [], 500, 600)).toEqual([]); });
