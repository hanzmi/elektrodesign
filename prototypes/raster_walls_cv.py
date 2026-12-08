import cv2, numpy as np, sys
out_tiles = []
for path, label in [(a.split('=')[0], a.split('=')[1]) for a in sys.argv[2:]]:
    im = cv2.imread(path); g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    g = cv2.GaussianBlur(g, (3,3), 0)
    _, ink = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    # stroke half-widths from distance transform sampled on the skeleton
    dt = cv2.distanceTransform(ink, cv2.DIST_L2, 3)
    sk = cv2.ximgproc.thinning(ink) if hasattr(cv2, 'ximgproc') else None
    vals = dt[(sk > 0)] if sk is not None else dt[dt > 0]
    thin = np.percentile(vals, 50); thick = np.percentile(vals, 97)
    k = int(max(3, round(thin + thick)))  # between thin and thick strokes
    ker = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    walls = cv2.morphologyEx(ink, cv2.MORPH_OPEN, ker)
    # drop small blobs (furniture, text) by area
    n, lab, st, _ = cv2.connectedComponentsWithStats(walls, 8)
    keep = np.zeros_like(walls)
    minarea = 0.0008 * walls.size
    for i in range(1, n):
        if st[i, cv2.CC_STAT_AREA] >= minarea: keep[lab == i] = 255
    # straight segments via probabilistic Hough on the wall mask
    lines = cv2.HoughLinesP(cv2.ximgproc.thinning(keep) if hasattr(cv2,'ximgproc') else keep, 1, np.pi/180, 30, minLineLength=int(0.03*max(g.shape)), maxLineGap=k*2)
    vis = cv2.addWeighted(im, 0.35, np.full_like(im, 255), 0.65, 0)
    vis[keep > 0] = (40, 40, 220)
    if lines is not None:
        for x1,y1,x2,y2 in lines[:,0]: cv2.line(vis, (x1,y1), (x2,y2), (0,160,0), max(1, k//3))
    h = 520; s = h / vis.shape[0]
    tile = cv2.resize(vis, (int(vis.shape[1]*s), h))
    cv2.putText(tile, f"{label}  k={k}px  segm={0 if lines is None else len(lines)}", (8, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0,0,0), 2)
    out_tiles.append(tile)
    print(label, im.shape, 'thin', round(float(thin),1), 'thick', round(float(thick),1), 'k', k, 'segments', 0 if lines is None else len(lines))
row = np.full((520, sum(t.shape[1] for t in out_tiles) + 10*(len(out_tiles)-1), 3), 255, np.uint8)
x = 0
for t in out_tiles: row[:, x:x+t.shape[1]] = t; x += t.shape[1] + 10
cv2.imwrite(sys.argv[1], row)
