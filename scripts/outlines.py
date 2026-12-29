"""Writes src/export/outlines.json: the shapes of the letters and music signs that go into a PDF.
Needed only if the fonts or the signs used change. pip install fonttools brotli, then: python3 scripts/outlines.py"""
import base64, io, json, re, glob
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
V = 'node_modules/vexflow/build/esm/src/'
font = lambda n: TTFont(io.BytesIO(base64.b64decode(open(V + f'fonts/{n}.js').read().split('base64,')[1].split("'")[0])))
signs = {int(x, 16) for f in glob.glob('src/**/*.ts*', recursive=True) for x in re.findall(r'\\u(E[0-9A-F]{3})', open(f).read(), re.I)}
# What the drawing library picks for itself: bar lines, clefs, meters, noteheads, stems and flags, accidentals, marks, dynamics, ornaments, rests, pedal, tuplet numbers, small notes
for a, b in [(0xe000, 0xe0ff), (0xe1d0, 0xe26f), (0xe4a0, 0xe5df), (0xe610, 0xe66f), (0xe880, 0xe88f), (0xeaa0, 0xeaaf), (0xeca0, 0xecbf)]: signs |= {*range(a, b + 1)}
letters = {*range(0x20, 0x17f), *range(0x370, 0x400), *range(0x400, 0x460), *range(0x2010, 0x2027), 0x20ac, 0x2122, 0x266d, 0x266e, 0x266f, 0x2669, 0x266a}
def shape(f, chars):
    cmap, gs, up = f.getBestCmap(), f.getGlyphSet(), 1000 / f['head'].unitsPerEm
    out = {}
    for c in sorted(chars & set(cmap)):
        pen = DecomposingRecordingPen(gs); gs[cmap[c]].draw(pen); ops = []; at = (0, 0)
        for op, pts in pen.value:
            if op == 'qCurveTo':  # TrueType curves become the cubic kind PDF uses
                if pts[-1] is None:  # a loop with no fixed point starts halfway between two of its handles
                    at = tuple((a + b) / 2 for a, b in zip(pts[-2], pts[0])); pts = (*pts[:-1], at); ops.append(('m', [at]))
                qs = [(pts[i], pts[i + 1] if i == len(pts) - 2 else tuple((a + b) / 2 for a, b in zip(pts[i], pts[i + 1]))) for i in range(len(pts) - 1)]
                for q, e in qs:
                    ops.append(('c', [tuple(a + 2 / 3 * (b - a) for a, b in zip(at, q)), tuple(a + 2 / 3 * (b - a) for a, b in zip(e, q)), e])); at = e
            else:
                ops.append(({'moveTo': 'm', 'lineTo': 'l', 'curveTo': 'c', 'closePath': 'h', 'endPath': 'h'}[op], list(pts)))
                if pts: at = pts[-1]
        out[chr(c)] = [round(gs[cmap[c]].width * up), ''.join(o + ' '.join(str(round(v * up)) for p in ps for v in p) for o, ps in ops)]
    return out
data = {'music': shape(font('bravura'), signs | {0x20}), 'text': shape(font('academico'), letters), 'bold': shape(font('academicobold'), letters)}
json.dump(data, open('src/export/outlines.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print({k: len(v) for k, v in data.items()})
