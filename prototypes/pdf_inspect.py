import sys, fitz, collections
for path in sys.argv[1:]:
    doc = fitz.open(path)
    print("=====", path)
    print("OCGs/layers:", doc.get_ocgs() if hasattr(doc,'get_ocgs') else None)
    try:
        print("layer configs:", doc.layer_ui_configs()[:40])
    except Exception as e:
        print("layer ui err", e)
    page = doc[0]
    d = page.get_drawings()
    print("drawings:", len(d))
    types = collections.Counter(x['type'] for x in d)
    print("types:", types)
    cols = collections.Counter((tuple(round(c,2) for c in x['color']) if x.get('color') else None, round(x.get('width') or 0,2)) for x in d)
    print("top stroke color/width:", cols.most_common(15))
    fills = collections.Counter(tuple(round(c,2) for c in x['fill']) if x.get('fill') else None for x in d)
    print("top fills:", fills.most_common(10))
    items = collections.Counter(len(x['items']) for x in d)
    print("items per path (top):", items.most_common(8))
    ops = collections.Counter(i[0] for x in d for i in x['items'])
    print("ops:", ops)
    layers = collections.Counter(x.get('layer') for x in d)
    print("layer attr:", layers.most_common(20))
    txt = page.get_text("dict")
    spans=[s for b in txt['blocks'] for l in b.get('lines',[]) for s in l['spans']]
    print("text spans:", len(spans))
    dirs = collections.Counter(tuple(round(v,2) for v in l['dir']) for b in txt['blocks'] for l in b.get('lines',[]))
    print("text dirs:", dirs.most_common(5))
    fonts = collections.Counter((s['font'], round(s['size'],1)) for s in spans)
    print("fonts:", fonts.most_common(8))
    imgs = page.get_images()
    print("images:", len(imgs))
