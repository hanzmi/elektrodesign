import sys, pymupdf as fitz, collections
doc = fitz.open(sys.argv[1]); page = doc[0]
print([v['name'] for v in doc.get_ocgs().values()])
d = page.get_drawings()
by = collections.defaultdict(list)
for x in d: by[x.get('layer') or ''].append(x)
for k,v in by.items():
    c = collections.Counter((x['type'], tuple(round(a,2) for a in (x.get('color') or x.get('fill') or ())), round(x.get('width') or 0,2), len(x['items'])) for x in v)
    print('---', repr(k), len(v), c.most_common(6))
