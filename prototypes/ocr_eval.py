import json, re, sys, collections, pymupdf as fitz
pdf = sys.argv[1]; jsons = sys.argv[2:]
gt = [w[4] for w in fitz.open(pdf)[0].get_text('words')]
norm = lambda s: s.strip('.,;:()[]"\'')
def fix(t):
    t = norm(t)
    m = re.match(r'^(FA|FI|QA|F1)([0-9A-Za-z|]+)$', t)
    if m:
        pre = 'FI' if m.group(1) in ('FI','F1') else m.group(1)
        tail = m.group(2)
        if pre=='FA' and tail.upper().startswith('R'): return pre+tail.upper()
        tail = tail.translate(str.maketrans({'O':'0','o':'0','I':'1','l':'1','T':'1','|':'1','i':'1'}))
        return pre+tail
    if re.match(r'^[BC][0-9OIlT|]+A?/[0-9OIlT|N+]+$', t):
        return t[0]+t[1:].translate(str.maketrans({'O':'0','I':'1','l':'1','T':'1','|':'1'}))
    return t
ocr = collections.Counter()
for j in jsons:
    c = collections.Counter(fix(w['t']) for w in json.load(open(j))['words'])
    for k,v in c.items(): ocr[k] = max(ocr[k], v)
cats = {'oznaceni (FA/FI/QA)': r'^(FA|FI|QA)\w*$', 'jmenovite hodnoty': r'^([BC]\d+A?/(1|3|1\+N)|\d+/4/0,03|3/\d+A)$', 'kabely': r'^(CYKY-J|\d+x\d+(,\d+)?)$', 'popisy s diakritikou': r'[ÁČĎÉĚÍŇÓŘŠŤÚŮÝŽáčďéěíňóřšťúůýž]'}
for name, rx in cats.items():
    c = collections.Counter(norm(t) for t in gt if re.search(rx, norm(t)))
    hit = sum(min(n, ocr[t]) for t, n in c.items()); tot = sum(c.values())
    print(f"{name:28s} {hit:3d}/{tot:<3d} = {100*hit/tot:5.1f} %  chybí: {[t for t in c if ocr[t]==0][:6]}")
