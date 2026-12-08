import sys, re, pymupdf as fitz, collections
doc = fitz.open(sys.argv[1]); page = doc[0]
spans=[]
for b in page.get_text("dict")['blocks']:
    for l in b.get('lines',[]):
        t=" ".join(s['text'] for s in l['spans']).strip()
        if t: spans.append((t, fitz.Rect(l['bbox']), tuple(round(v,2) for v in l['dir'])))
DEV=re.compile(r'^(FA|FI|QA|QF|FU|KM|KA)\w*$')
RAT=re.compile(r'^[BCD]\d+A?/(1|1\+N|3|3\+N)$|^\d+/\d/0,0?3$|^3/\d+A$')
CAB=re.compile(r'^(CYKY|CXKH|J-Y|CY)')
CIR=re.compile(r'^(\d+(\.\w+)?)\s*-\s*(.+)$')
cols=collections.defaultdict(list)
for t,r,d in spans:
    cx=round(((r.x0+r.x1)/2)/6)*6
    cols[cx].append((r.y0,t,d))
rows=[]
for cx in sorted(cols):
    items=sorted(cols[cx])
    dev=[t for y,t,d in items if DEV.match(t)]
    rat=[t for y,t,d in items if RAT.match(t)]
    cab=[t for y,t,d in items if CAB.match(t)]
    cir=[t for y,t,d in items if CIR.match(t) and d==(0.0,-1.0)]
    if dev or cab or cir: rows.append((cx,dev,rat,cab,cir))
for r in rows: print(r)
print("devices:", sorted({t for t,_,_ in spans if DEV.match(t)}, key=lambda s:(s[:2], int(re.sub(r'\D','',s) or 0))))
