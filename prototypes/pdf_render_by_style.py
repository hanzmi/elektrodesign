import sys, pymupdf as fitz, collections
src = fitz.open(sys.argv[1]); page = src[0]
clip = fitz.Rect(*[float(v) for v in sys.argv[2].split(',')]) if len(sys.argv)>2 else page.rect
d = page.get_drawings()
groups = collections.defaultdict(list)
for x in d:
    key = (x['type'], round(x.get('width') or 0,2), tuple(round(a,2) for a in (x.get('color') or x.get('fill') or ())))
    groups[key].append(x)
out = fitz.open()
for key, items in sorted(groups.items(), key=lambda kv:-len(kv[1]))[:12]:
    p = out.new_page(width=page.rect.width, height=page.rect.height)
    sh = p.new_shape()
    for x in items:
        for it in x['items']:
            if it[0]=='l': sh.draw_line(it[1], it[2])
            elif it[0]=='c': sh.draw_bezier(it[1], it[2], it[3], it[4])
            elif it[0]=='re': sh.draw_rect(it[1])
            elif it[0]=='qu': sh.draw_quad(it[1])
        if x['type']=='f' or 'f' in x['type']:
            sh.finish(fill=(0,0,0), color=None, closePath=x.get('closePath',False))
        else:
            sh.finish(color=(0,0,0), width=max(x.get('width') or 0.5, 0.6))
    sh.commit()
    p.insert_text((40,40), f"{key} n={len(items)}", fontsize=30, color=(1,0,0))
    pix = p.get_pixmap(clip=clip, dpi=40)
    fn = f"/home/claude/out_{key[0]}_{key[1]}_{len(items)}.png"
    pix.save(fn); print(fn)
