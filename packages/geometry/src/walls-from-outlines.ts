import { lineIntersection } from './segment';
import { type Vec2, add, cross, distance, dot, length, perpLeft, scale, sub } from './vec2';

/**
 * Stěny z obrysů zdiva (SPEC Modul 1, krok 4; docs/plan/M1b.md §4.4).
 *
 * Vstupem jsou úsečky líců stěn v mm (z PDF po přepočtu měřítkem). Postup:
 * 1. párování rovnoběžných protilehlých líců (nejbližší líc na každé straně, vzájemně),
 * 2. z každé dvojice úsek osy s tloušťkou = vzdálenost líců,
 * 3. spojení souosých úseků stejné tloušťky; mezery mezi nimi jsou otvory nebo T-styky,
 * 4. vyřazení úseků ležících uvnitř jiné stěny (pilíře, ostění),
 * 5. protažení konců os do rohů a T-styků,
 * 6. uzavření rohu, kde se osy kolmých stěn nepotkají (zesílené zdivo, M1c Q4),
 * 7. rozdělení stěn v uzlech a křížení.
 *
 * Tolerance jsou geometrické, ne normové; ladí se proti golden testu dum-01.
 */

export interface OutlineSegment {
  a: Vec2;
  b: Vec2;
  /**
   * Na které straně líce je zdivo: 1 = vlevo od směru a → b (`perpLeft`), -1 = vpravo.
   * Zná ho jen rastr; s ním se nespárují líce přes vzduch mezi dvěma blízkými stěnami.
   */
  ink?: 1 | -1;
}

export interface WallsFromOutlinesOptions {
  /** Skladby stěn z importního profilu, na které se přichytí změřená tloušťka. */
  thicknessesMm: readonly number[];
  minThicknessMm?: number;
  maxThicknessMm?: number;
  /** Nejmenší společná délka dvou líců, aby šlo o stěnu. */
  minOverlapMm?: number;
  /** Nejširší mezera (otvor), přes kterou se souosé úseky spojí do jedné stěny. */
  maxGapMm?: number;
  /** Tolerance přichycení tloušťky na skladbu profilu. */
  snapToleranceMm?: number;
  /**
   * Přísný režim: stěna vznikne jen z dvojice líců, jejíž tloušťka sedí na skladbu profilu.
   * Ostatní dvojice (typicky šrafy) se vrátí v `rejected`. Bez skladeb v profilu se neuplatní.
   */
  strictThickness?: boolean;
  /**
   * Nejistota polohy líců (mm). Rastr zadá ~1,5 px: tloušťka tahu kolísá o celý pixel.
   * Zvětší toleranci nejbližšího líce (výchozí 1 mm) i souososti a shody tlouštěk
   * při spojování úseků (výchozí 5 mm).
   */
  faceToleranceMm?: number;
  /**
   * T-styk přes otvor (rastr): volný konec stěny mířící kolmo na jinou stěnu nejvýše tak
   * daleko od jejího líce se protáhne na její osu a úsek se stane mezerou (dveře u styku).
   * Výchozí 0 = vypnuto; u PDF zůstává průchod před stěnou volný (M1c).
   */
  tJoinGapMm?: number;
  /**
   * Vzájemně nejbližší líc posuzovat jen mezi kandidáty, kteří se podél líce překrývají
   * (rastr: stěna měnící tloušťku). Výchozí false = nejbližší přes celý líc (PDF, M1b).
   */
  nearestByOverlap?: boolean;
}

export interface WallProposal {
  /** Indexy do `nodes`. */
  start: number;
  end: number;
  thicknessMm: number;
  measuredThicknessMm: number;
  /** Tloušťka přichycena na skladbu profilu. */
  snapped: boolean;
  confidence: number;
}

/** Mezera v líci stěny (kandidát na otvor), vzdálenosti od počátečního uzlu stěny po ose. */
export interface WallGap {
  wall: number;
  fromMm: number;
  toMm: number;
}

export interface WallsFromOutlines {
  nodes: Vec2[];
  walls: WallProposal[];
  gaps: WallGap[];
  /** Dvojice líců vyřazené přísným režimem (tloušťka mimo skladby profilu). */
  rejected: { thicknessMm: number; lengthMm: number }[];
  /** Rohy, které se samy neuzavřely (konce dál než CORNER_CLOSE_MM): průsečík os a delší mezera. */
  unclosedCorners: { x: number; y: number; gapMm: number }[];
}

const PARALLEL_SIN = Math.sin((1 * Math.PI) / 180);
const PERPENDICULAR_SIN = Math.sin((10 * Math.PI) / 180);
/** Souosost úseků a shoda tlouštěk (mm). */
const COLLINEAR_TOL = 5;
/** Sloučení uzlů a dosah konců os (mm). */
const NODE_TOL = 10;
const JOIN_TOL = 20;
/** Roh se uzavře sám, když oba konce leží nejvýše tak daleko od průsečíku os (M1c Q4). */
const CORNER_CLOSE_MM = 1000;
/** Větší mezera v rohu se jen nahlásí ke kontrole, pokud nepřesáhne tuto vzdálenost. */
const CORNER_REPORT_MM = 3000;
const NEAR_PERPENDICULAR_COS = Math.sin((10 * Math.PI) / 180);

interface Line {
  a: Vec2;
  u: Vec2;
  len: number;
  ink?: 1 | -1;
}

const lineOf = (a: Vec2, b: Vec2, ink?: 1 | -1): Line | null => {
  const len = distance(a, b);
  if (len < 1e-6) return null;
  return { a, u: scale(sub(b, a), 1 / len), len, ...(ink ? { ink } : {}) };
};

/** Úsek osy (stěna) s tloušťkou; `t` = změřená tloušťka. */
interface Axis {
  a: Vec2;
  b: Vec2;
  t: number;
  /** Mezery v líci jako body na ose (před protažením konců). */
  gaps: [Vec2, Vec2][];
}

export function wallsFromOutlines(
  segments: readonly OutlineSegment[],
  options: WallsFromOutlinesOptions,
): WallsFromOutlines {
  const minT = options.minThicknessMm ?? 50;
  const maxT = options.maxThicknessMm ?? 600;
  const minOverlap = options.minOverlapMm ?? 100;
  const maxGap = options.maxGapMm ?? 6000;
  const snapTol = options.snapToleranceMm ?? 15;
  const faceTol = options.faceToleranceMm ?? 0;
  const nearTol = Math.max(1, faceTol);

  const lines = segments.map((s) => lineOf(s.a, s.b, s.ink)).filter((l): l is Line => l !== null);

  // 1. kandidáti: rovnoběžné líce ve vzdálenosti tloušťky stěny s dostatečným překryvem
  interface Candidate {
    j: number;
    d: number;
    t0: number;
    t1: number;
  }
  const candidates: Candidate[][] = lines.map((s, i) => {
    const n = perpLeft(s.u);
    const out: Candidate[] = [];
    lines.forEach((o, j) => {
      if (j === i || Math.abs(cross(s.u, o.u)) > PARALLEL_SIN) return;
      const ob = add(o.a, scale(o.u, o.len));
      const d = dot(sub(o.a, s.a), n);
      if (Math.abs(d) < minT || Math.abs(d) > maxT) return;
      // se stranou zdiva: obě strany musí ležet mezi líci (jinak je mezi nimi vzduch)
      if (s.ink && o.ink) {
        const toward = Math.sign(d);
        if (s.ink !== toward) return;
        if (o.ink * Math.sign(dot(perpLeft(o.u), n)) !== -toward) return;
      }
      const p0 = dot(sub(o.a, s.a), s.u);
      const p1 = dot(sub(ob, s.a), s.u);
      const t0 = Math.max(0, Math.min(p0, p1));
      const t1 = Math.min(s.len, Math.max(p0, p1));
      if (t1 - t0 >= minOverlap) out.push({ j, d, t0, t1 });
    });
    return out;
  });
  // nejbližší líc na téže straně; s `nearestByOverlap` jen mezi kandidáty s protínajícím se
  // překryvem (dlouhý líc proti stěně, která mění tloušťku, se spáruje s oběma úseky)
  const byOverlap = options.nearestByOverlap ?? false;
  const isNearest = (i: number, c: Candidate) =>
    !candidates[i]!.some(
      (o) =>
        Math.sign(o.d) === Math.sign(c.d) &&
        Math.abs(o.d) < Math.abs(c.d) - nearTol &&
        (!byOverlap || Math.min(o.t1, c.t1) - Math.max(o.t0, c.t0) > 0),
    );

  // 2. vzájemně nejbližší dvojice → úseky os
  const pieces: Axis[] = [];
  candidates.forEach((cs, i) => {
    const s = lines[i]!;
    const n = perpLeft(s.u);
    for (const c of cs) {
      if (c.j < i || !isNearest(i, c)) continue;
      const back = candidates[c.j]!.find((b) => b.j === i);
      if (!back || !isNearest(c.j, back)) continue;
      const mid = scale(n, c.d / 2);
      pieces.push({
        a: add(add(s.a, scale(s.u, c.t0)), mid),
        b: add(add(s.a, scale(s.u, c.t1)), mid),
        t: Math.abs(c.d),
        gaps: [],
      });
    }
  });

  // 3. souosé úseky stejné tloušťky → jedna stěna, mezery zapamatovat
  let walls = mergeCollinear(pieces, maxGap, Math.max(COLLINEAR_TOL, faceTol));

  // 4. úseky uvnitř delší stěny (pilíř, ostění) nejsou stěny
  walls = walls.filter(
    (w) =>
      !walls.some(
        (o) =>
          o !== w &&
          distance(o.a, o.b) > distance(w.a, w.b) &&
          insideBand(w.a, o) &&
          insideBand(w.b, o),
      ),
  );

  // přísný režim: jen tloušťky ze skladeb profilu
  const rejected: WallsFromOutlines['rejected'] = [];
  if (options.strictThickness && options.thicknessesMm.length > 0) {
    walls = walls.filter((w) => {
      if (snapThickness(w.t, options.thicknessesMm, snapTol).snapped) return true;
      rejected.push({ thicknessMm: round1(w.t), lengthMm: round1(distance(w.a, w.b)) });
      return false;
    });
  }

  // mezera, do které ústí jiná stěna, je T-styk, ne otvor: odečte se pás té stěny;
  // zbytek aspoň minOverlap dlouhý je otvor těsně u styku (okno hned vedle příčky)
  for (const w of walls) {
    const u = unit(sub(w.b, w.a));
    const along = (p: Vec2) => dot(sub(p, w.a), u);
    w.gaps = w.gaps.flatMap(([g0, g1]) => {
      const [s0, s1] = [along(g0), along(g1)].sort((m, n) => m - n) as [number, number];
      let parts: [number, number][] = [[s0, s1]];
      let joined = false;
      const cut = (c: number, t: number) => {
        joined = true;
        parts = parts.flatMap(
          ([a, b]): [number, number][] =>
            [
              [a, Math.min(b, c - t / 2)],
              [Math.max(a, c + t / 2), b],
            ].filter(([x, y]) => y! > x!) as [number, number][],
        );
      };
      for (const o of walls) {
        if (o === w) continue;
        for (const p of [o.a, o.b]) if (inGap(p, w, g0, g1)) cut(along(p), o.t);
        // stěna, která mezerou prochází (křížení), ji také přerušuje
        const ou = unit(sub(o.b, o.a));
        if (Math.abs(cross(u, ou)) < PERPENDICULAR_SIN) continue;
        const hit = lineIntersection(w.a, u, o.a, ou);
        if (!hit || hit.u <= JOIN_TOL || hit.u >= distance(o.a, o.b) - JOIN_TOL) continue;
        if (hit.s >= s0 - JOIN_TOL && hit.s <= s1 + JOIN_TOL) cut(hit.s, o.t);
      }
      if (!joined) return [[g0, g1] as [Vec2, Vec2]];
      return parts
        .filter(([a, b]) => b - a >= minOverlap)
        .map(([a, b]) => [add(w.a, scale(u, a)), add(w.a, scale(u, b))] as [Vec2, Vec2]);
    });
  }

  // 5. protažení konců do rohů a T-styků
  const moved = walls.map((w) => ({ ...w }));
  walls.forEach((w, wi) => {
    for (const end of ['a', 'b'] as const) {
      const p = w[end];
      const out = end === 'a' ? unit(sub(w.a, w.b)) : unit(sub(w.b, w.a));
      let best: { s: number; x: Vec2 } | null = null;
      walls.forEach((o, oi) => {
        if (oi === wi) return;
        const ou = unit(sub(o.b, o.a));
        if (Math.abs(cross(out, ou)) < PERPENDICULAR_SIN) return;
        const hit = lineIntersection(p, out, o.a, ou);
        if (!hit) return;
        const reach = o.t / 2 + JOIN_TOL;
        if (hit.s < -JOIN_TOL || hit.s > reach) return;
        const along = dot(sub(hit.point, o.a), ou);
        const slack = w.t / 2 + JOIN_TOL;
        if (along < -slack || along > distance(o.a, o.b) + slack) return;
        if (!best || Math.abs(hit.s) < Math.abs(best.s)) best = { s: hit.s, x: hit.point };
      });
      if (best) moved[wi]![end] = (best as { x: Vec2 }).x;
    }
  });
  walls = moved;

  // 6. uzavření rohu
  const unclosedCorners = closeCorners(walls, lines, maxGap);

  // 6b. konec stěny (i v rohu s jinou stěnou) těsně před kolmou stěnou, jejíž konec je těsně za průsečíkem os:
  // obě se protáhnou do průsečíku (stěna mění tloušťku s jedním lícem v rovině – osy se
  // o půl rozdílu tlouštěk minou a krok 5 je o tolerance nespojí)
  walls.forEach((w) => {
    for (const end of ['a', 'b'] as const) {
      const p = w[end];
      const out = end === 'a' ? unit(sub(w.a, w.b)) : unit(sub(w.b, w.a));
      for (const o of walls) {
        if (o === w) continue;
        const ou = unit(sub(o.b, o.a));
        if (Math.abs(cross(out, ou)) < Math.cos((10 * Math.PI) / 180)) continue;
        const hit = lineIntersection(p, out, o.a, ou);
        const reach = o.t / 2 + JOIN_TOL + faceTol;
        if (!hit || hit.s < 0 || hit.s > reach) continue;
        const len = distance(o.a, o.b);
        const beyond = hit.u < 0 ? -hit.u : hit.u - len;
        if (beyond <= 0 || beyond > Math.max(o.t, w.t) / 2 + JOIN_TOL + faceTol) continue;
        w[end] = hit.point;
        if (hit.u < 0) o.a = hit.point;
        else o.b = hit.point;
        break;
      }
    }
  });

  // 7. T-styk přes otvor (jen se zapnutým `tJoinGapMm`): volný konec mířící kolmo na stěnu
  // do té vzdálenosti od jejího líce se protáhne na její osu, úsek je mezera (dveře u styku)
  const tJoinGap = options.tJoinGapMm ?? 0;
  if (tJoinGap > 0)
    walls.forEach((w, wi) => {
      for (const end of ['a', 'b'] as const) {
        const p = w[end];
        if (walls.some((o, oi) => oi !== wi && insideBand(p, o))) continue;
        const out = end === 'a' ? unit(sub(w.a, w.b)) : unit(sub(w.b, w.a));
        let best: { s: number; x: Vec2; face: number } | null = null;
        walls.forEach((o, oi) => {
          if (oi === wi) return;
          const ou = unit(sub(o.b, o.a));
          if (Math.abs(cross(out, ou)) < Math.cos((10 * Math.PI) / 180)) return;
          const hit = lineIntersection(p, out, o.a, ou);
          if (!hit) return;
          const face = hit.s - o.t / 2;
          if (face <= 0 || face > tJoinGap) return;
          const along = dot(sub(hit.point, o.a), ou);
          if (along < 0 || along > distance(o.a, o.b)) return;
          if (!best || hit.s < best.s) best = { s: hit.s, x: hit.point, face };
        });
        if (!best) continue;
        const b = best as { s: number; x: Vec2; face: number };
        w.gaps.push([p, add(p, scale(out, b.face))]);
        w[end] = b.x;
      }
    });

  // rozdělení stěn v T-stycích a kříženích
  const cuts: Vec2[][] = walls.map(() => []);
  walls.forEach((w, wi) => {
    const wu = unit(sub(w.b, w.a));
    const wl = distance(w.a, w.b);
    walls.forEach((o, oi) => {
      if (oi === wi) return;
      const ou = unit(sub(o.b, o.a));
      if (Math.abs(cross(wu, ou)) < PERPENDICULAR_SIN) return;
      const hit = lineIntersection(w.a, wu, o.a, ou);
      if (!hit) return;
      const ol = distance(o.a, o.b);
      const onO = hit.u >= -NODE_TOL && hit.u <= ol + NODE_TOL;
      if (onO && hit.s > NODE_TOL && hit.s < wl - NODE_TOL) cuts[wi]!.push(hit.point);
    });
  });

  const nodes: Vec2[] = [];
  const nodeOf = (p: Vec2) => {
    const i = nodes.findIndex((n) => distance(n, p) <= NODE_TOL);
    if (i >= 0) return i;
    nodes.push(p);
    return nodes.length - 1;
  };

  const result: WallsFromOutlines = { nodes, walls: [], gaps: [], rejected, unclosedCorners };
  walls.forEach((w, wi) => {
    const wu = unit(sub(w.b, w.a));
    const at = (p: Vec2) => dot(sub(p, w.a), wu);
    const points = [w.a, ...cuts[wi]!.sort((p, q) => at(p) - at(q)), w.b];
    const snap = snapThickness(w.t, options.thicknessesMm, snapTol);
    for (let k = 0; k + 1 < points.length; k++) {
      const p = points[k]!;
      const q = points[k + 1]!;
      if (distance(p, q) <= NODE_TOL) continue;
      const start = nodeOf(p);
      const end = nodeOf(q);
      if (start === end) continue;
      const index = result.walls.length;
      result.walls.push({
        start,
        end,
        thicknessMm: snap.value,
        measuredThicknessMm: round1(w.t),
        snapped: snap.snapped,
        confidence: snap.snapped ? 0.9 : 0.6,
      });
      const s = nodes[start]!;
      const len = distance(nodes[start]!, nodes[end]!);
      const du = unit(sub(nodes[end]!, s));
      // mezera přes uzel rozdělení se ořízne na každý úsek, kterého se týká
      for (const [g0, g1] of w.gaps) {
        const f = dot(sub(g0, s), du);
        const t = dot(sub(g1, s), du);
        const lo = Math.max(0, Math.min(f, t));
        const hi = Math.min(len, Math.max(f, t));
        if (hi - lo <= NODE_TOL) continue;
        // zaokrouhlení nesmí konec mezery posunout za konec stěny
        const toMm = Math.min(round1(hi), Math.floor(len * 10) / 10);
        result.gaps.push({ wall: index, fromMm: round1(lo), toMm });
      }
    }
  });
  return result;
}

/**
 * Volné konce kolmých stěn, jejichž osy se protnou za oběma konci, se protáhnou do průsečíku:
 * - konce nejvýše CORNER_CLOSE_MM od průsečíku (posunuté konce os), nebo
 * - vnější líce obou stěn se ve výkresu potkají v rohu (zesílené zdivo v rohu – vnitřní líc
 *   je odsazený, takže dvojice líců a tím ani osa do rohu nedojde).
 * Úsek vnějšího líce, který při protažení chybí mezi koncem a rohem, je mezera (otvor u rohu).
 * Ostatní dvojice volných konců do CORNER_REPORT_MM se vrátí ke kontrole.
 */
function closeCorners(walls: Axis[], lines: readonly Line[], maxGap: number) {
  type End = { wi: number; end: 'a' | 'b' };
  const isFree = ({ wi, end }: End) =>
    !walls.some((o, oi) => oi !== wi && insideBand(walls[wi]![end], o));
  const ends: End[] = walls
    .flatMap((_, wi) => [
      { wi, end: 'a' as const },
      { wi, end: 'b' as const },
    ])
    .filter(isFree);
  const outOf = ({ wi, end }: End) => {
    const w = walls[wi]!;
    return end === 'a' ? unit(sub(w.a, w.b)) : unit(sub(w.b, w.a));
  };

  interface Pair {
    e: End;
    f: End;
    x: Vec2;
    s: number;
    u: number;
    gapE: [number, number] | null;
    gapF: [number, number] | null;
    closable: boolean;
  }
  const pairs: Pair[] = [];
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      const e = ends[i]!;
      const f = ends[j]!;
      if (e.wi === f.wi) continue;
      const ue = outOf(e);
      const uf = outOf(f);
      if (Math.abs(dot(ue, uf)) > NEAR_PERPENDICULAR_COS) continue;
      const we = walls[e.wi]!;
      const wf = walls[f.wi]!;
      const hit = lineIntersection(we[e.end], ue, wf[f.end], uf);
      if (!hit || hit.s < -JOIN_TOL || hit.u < -JOIN_TOL) continue;
      const near = hit.s <= CORNER_CLOSE_MM && hit.u <= CORNER_CLOSE_MM;
      // vnější roh: líc stěny e na straně, kam pokračuje f, a naopak
      const corner = add(add(hit.point, scale(uf, we.t / 2)), scale(ue, wf.t / 2));
      const faceE = faceCoverage(lines, corner, scale(ue, -1));
      const faceF = faceCoverage(lines, corner, scale(uf, -1));
      // délka vnějšího líce od rohu zpět ke konci osy
      const spanE = hit.s + wf.t / 2;
      const spanF = hit.u + we.t / 2;
      // líc musí z rohu vést aspoň přes tloušťku druhé stěny
      const outer =
        faceE !== null &&
        faceF !== null &&
        hit.s <= maxGap &&
        hit.u <= maxGap &&
        faceE > wf.t / 2 + JOIN_TOL &&
        faceF > we.t / 2 + JOIN_TOL;
      if (!near && !outer && Math.max(hit.s, hit.u) > CORNER_REPORT_MM) continue;
      // úsek líce mezi koncem osy a začátkem souvislého líce od rohu = otvor u rohu
      const gapOf = (face: number | null, span: number): [number, number] | null =>
        outer && face! < span - JOIN_TOL ? [0, span - face!] : null;
      pairs.push({
        e,
        f,
        x: hit.point,
        s: hit.s,
        u: hit.u,
        gapE: gapOf(faceE, spanE),
        gapF: gapOf(faceF, spanF),
        closable: near || outer,
      });
    }
  }

  // každý konec nejvýše jednou, nejbližší rohy napřed
  pairs.sort((p, q) => Math.max(p.s, p.u) - Math.max(q.s, q.u));
  const used = new Set<string>();
  const key = ({ wi, end }: End) => `${wi}${end}`;
  const unclosed: { x: number; y: number; gapMm: number }[] = [];
  for (const p of pairs) {
    if (used.has(key(p.e)) || used.has(key(p.f))) continue;
    used.add(key(p.e));
    used.add(key(p.f));
    if (!p.closable) {
      unclosed.push({
        x: round1(p.x.x),
        y: round1(p.x.y),
        gapMm: round1(Math.max(p.s, p.u)),
      });
      continue;
    }
    for (const [end, gap] of [
      [p.e, p.gapE],
      [p.f, p.gapF],
    ] as const) {
      const w = walls[end.wi]!;
      const old = w[end.end];
      const out = outOf(end);
      if (gap) w.gaps.push([add(old, scale(out, gap[0])), add(old, scale(out, gap[1]))]);
      w[end.end] = p.x;
    }
  }

  // T-styk se zesíleným koncem: líc stěny ve výkresu pokračuje od konce osy až k líci kolmé
  // stěny (osa nedojde, protože konec je tlustší – předstěna, pilíř). Průchod mezi koncem
  // příčky a stěnou žádný líc nemá, takže se nezavře.
  for (const e of ends) {
    if (used.has(key(e))) continue;
    const w = walls[e.wi]!;
    const p = w[e.end];
    const out = outOf(e);
    const n = perpLeft(out);
    let best: { s: number; x: Vec2 } | null = null;
    walls.forEach((o, oi) => {
      if (oi === e.wi) return;
      const ou = unit(sub(o.b, o.a));
      if (Math.abs(dot(out, ou)) > NEAR_PERPENDICULAR_COS) return;
      const hit = lineIntersection(p, out, o.a, ou);
      if (!hit || hit.s <= JOIN_TOL || hit.s > CORNER_REPORT_MM) return;
      if (hit.u < 0 || hit.u > distance(o.a, o.b)) return;
      const need = hit.s - o.t / 2 - JOIN_TOL;
      const faced = [1, -1].some(
        (side) => (faceCoverage(lines, add(p, scale(n, (side * w.t) / 2)), out) ?? 0) >= need,
      );
      if (faced && (!best || hit.s < best.s)) best = { s: hit.s, x: hit.point };
    });
    if (best) w[e.end] = (best as { x: Vec2 }).x;
  }
  return unclosed;
}

/**
 * Souvislá délka líce (úseček výkresu) od bodu `from` ve směru `dir`; null, když tam líc není.
 * Úsečky na sebe musí navazovat do JOIN_TOL.
 */
function faceCoverage(lines: readonly Line[], from: Vec2, dir: Vec2): number | null {
  const intervals = lines
    .filter(
      (l) =>
        Math.abs(cross(l.u, dir)) <= PARALLEL_SIN &&
        Math.abs(cross(dir, sub(l.a, from))) <= COLLINEAR_TOL,
    )
    .map((l) => {
      const s0 = dot(sub(l.a, from), dir);
      const s1 = s0 + dot(l.u, dir) * l.len;
      return { lo: Math.min(s0, s1), hi: Math.max(s0, s1) };
    })
    .sort((m, n) => m.lo - n.lo);
  let reach: number | null = null;
  for (const iv of intervals) {
    if (reach === null) {
      if (iv.lo > JOIN_TOL || iv.hi < 0) continue;
      reach = iv.hi;
    } else if (iv.lo <= reach + JOIN_TOL) reach = Math.max(reach, iv.hi);
  }
  return reach;
}

const unit = (v: Vec2): Vec2 => scale(v, 1 / (length(v) || 1));
const round1 = (n: number) => Math.round(n * 10) / 10 + 0;

function snapThickness(t: number, list: readonly number[], tol: number) {
  let best: number | null = null;
  for (const c of list)
    if (Math.abs(c - t) <= tol && (best === null || Math.abs(c - t) < Math.abs(best - t))) best = c;
  return best === null ? { value: round1(t), snapped: false } : { value: best, snapped: true };
}

/** Bod leží v pásu stěny (mezi líci, v délce stěny). */
function insideBand(p: Vec2, w: Axis): boolean {
  const u = unit(sub(w.b, w.a));
  const along = dot(sub(p, w.a), u);
  const off = Math.abs(cross(u, sub(p, w.a)));
  return along >= -JOIN_TOL && along <= distance(w.a, w.b) + JOIN_TOL && off <= w.t / 2 + JOIN_TOL;
}

/** Konec jiné stěny ústí do mezery g0–g1 stěny w. */
function inGap(p: Vec2, w: Axis, g0: Vec2, g1: Vec2): boolean {
  const u = unit(sub(w.b, w.a));
  const lo = Math.min(dot(sub(g0, w.a), u), dot(sub(g1, w.a), u));
  const hi = Math.max(dot(sub(g0, w.a), u), dot(sub(g1, w.a), u));
  const along = dot(sub(p, w.a), u);
  const off = Math.abs(cross(u, sub(p, w.a)));
  return along >= lo - JOIN_TOL && along <= hi + JOIN_TOL && off <= w.t / 2 + JOIN_TOL;
}

/** Spojí souosé úseky stejné tloušťky; mezery do `maxGap` zapamatuje jako body na ose. */
function mergeCollinear(pieces: readonly Axis[], maxGap: number, tol: number): Axis[] {
  const used = new Set<number>();
  const out: Axis[] = [];
  pieces.forEach((p, i) => {
    if (used.has(i)) return;
    const u = unit(sub(p.b, p.a));
    const group = pieces
      .map((q, j) => ({ q, j }))
      .filter(
        ({ q, j }) =>
          !used.has(j) &&
          Math.abs(q.t - p.t) <= tol &&
          Math.abs(cross(u, unit(sub(q.b, q.a)))) <= PARALLEL_SIN &&
          Math.abs(cross(u, sub(q.a, p.a))) <= tol &&
          Math.abs(cross(u, sub(q.b, p.a))) <= tol,
      );
    const intervals = group
      .map(({ q }) => {
        const s0 = dot(sub(q.a, p.a), u);
        const s1 = dot(sub(q.b, p.a), u);
        return { lo: Math.min(s0, s1), hi: Math.max(s0, s1), q };
      })
      .sort((m, n) => m.lo - n.lo);
    // úseky se spojují postupně; mezera nad maxGap začne novou stěnu
    let cur: { lo: number; hi: number; members: Axis[]; gaps: [number, number][] } | null = null;
    const flush = () => {
      if (!cur) return;
      const total = cur.members.reduce((s, m) => s + distance(m.a, m.b), 0);
      const t = cur.members.reduce((s, m) => s + m.t * distance(m.a, m.b), 0) / total;
      // osa = vážený průměr odsazení úseků od přímky prvního úseku
      const off =
        cur.members.reduce(
          (s, m) => s + cross(u, sub(scale(add(m.a, m.b), 0.5), p.a)) * distance(m.a, m.b),
          0,
        ) / total;
      const n = perpLeft(u);
      const base = add(p.a, scale(n, off));
      const at = (s: number) => add(base, scale(u, s));
      out.push({
        a: at(cur.lo),
        b: at(cur.hi),
        t,
        gaps: cur.gaps.map(([g0, g1]) => [at(g0), at(g1)]),
      });
    };
    for (const iv of intervals) {
      if (cur && iv.lo <= cur.hi + 1) {
        cur.hi = Math.max(cur.hi, iv.hi);
        cur.members.push(iv.q);
      } else if (cur && iv.lo - cur.hi <= maxGap) {
        cur.gaps.push([cur.hi, iv.lo]);
        cur.hi = iv.hi;
        cur.members.push(iv.q);
      } else {
        flush();
        cur = { lo: iv.lo, hi: iv.hi, members: [iv.q], gaps: [] };
      }
    }
    flush();
    for (const { j } of group) used.add(j);
  });
  return out;
}
