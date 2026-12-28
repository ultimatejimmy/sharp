// A small XML reader. It ignores doctypes and never fetches or expands anything,
// so a strange file can at worst fail to open.
export interface El { tag: string; attr: Record<string, string>; kids: El[]; text: string }

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
  if (e[0] !== '#') return NAMED[e] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});

export function parseXml(s: string): El {
  const root: El = { tag: '', attr: {}, kids: [], text: '' }, stack = [root];
  let i = 0;
  const skip = (end: string) => { const j = s.indexOf(end, i); if (j < 0) throw new Error('Unfinished XML'); i = j + end.length; };
  while (i < s.length) {
    const top = stack[stack.length - 1];
    if (s[i] !== '<') {
      let j = s.indexOf('<', i); if (j < 0) j = s.length;
      top.text += decode(s.slice(i, j)); i = j;
    } else if (s.startsWith('<!--', i)) skip('-->');
    else if (s.startsWith('<![CDATA[', i)) { const a = i + 9; skip(']]>'); top.text += s.slice(a, i - 3); }
    else if (s.startsWith('<?', i)) skip('?>');
    else if (s.startsWith('<!', i)) { // a doctype, perhaps with a [ ... ] part
      const gt = s.indexOf('>', i), br = s.indexOf('[', i);
      if (br >= 0 && br < gt) skip(']');
      skip('>');
    } else if (s[i + 1] === '/') {
      const a = i + 2; skip('>');
      if (stack.length < 2 || top.tag !== s.slice(a, i - 1).trim()) throw new Error('Mismatched XML');
      stack.pop();
    } else {
      const m = /<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
      m.lastIndex = i;
      const r = m.exec(s); if (!r) throw new Error('Bad XML');
      const el: El = { tag: r[1], attr: {}, kids: [], text: '' };
      for (const a of r[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) el.attr[a[1]] = decode(a[2] ?? a[3]);
      top.kids.push(el); i = m.lastIndex;
      if (!r[3]) stack.push(el);
    }
  }
  if (stack.length !== 1 || !root.kids.length) throw new Error('Unfinished XML');
  return root.kids[0];
}
export const all = (e: El | undefined, tag: string) => e?.kids.filter((k) => k.tag === tag) ?? [];
export const one = (e: El | undefined, ...path: string[]): El | undefined => path.reduce<El | undefined>((x, t) => x?.kids.find((k) => k.tag === t), e);
export const textOf = (e: El | undefined, ...path: string[]) => one(e, ...path)?.text.trim() ?? '';
export const numOf = (e: El | undefined, ...path: string[]) => { const t = textOf(e, ...path), n = Number(t); return t && Number.isFinite(n) ? n : undefined; };
