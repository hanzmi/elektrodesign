import {
  type FormBlockPiece,
  type FormBlockType,
  type FormBlockWall,
  type Id,
  type Project,
  blockRowStage,
} from '@ed/core';
import { foundationTakeoff } from './foundation';
import type { BlockWallShape } from './foundation-blocks';
import { type CutNeed, shareCuts } from './masonry-order';
import { type Vec2, add, cross, dot, normalize, perpLeft, scale, sub } from './vec2';

/** Položený kus. Poloha `x` je podél průběžného běhu, `atMm` od začátku úseku bednění. */
export interface LaidBlock {
  id: string;
  wallId: Id;
  typeId: Id;
  lineId: Id;
  /** Řada úseku od 1 a pořadí řady v celém běhu od 0. */
  row: number;
  course: number;
  x0: number;
  x1: number;
  atMm: number;
  lengthMm: number;
  kind: FormBlockPiece['kind'];
  code: string;
  cut: boolean;
  /** Původní čelo dořezu; null = může být kterékoli. */
  end: CutNeed['end'];
  /** Ručně položený nebo zamčený. */
  fixed: boolean;
  /** Otočený o 180°, dutiny se počítají od druhého čela. */
  turned: boolean;
  /** Číslo řezané tvárnice; null = celý kus. */
  source: number | null;
  stage: number | null;
  /** Do kusu zasahuje prostup, který potřebuje doložený detail. */
  detail: boolean;
  polygon: Vec2[];
  z0: number;
  z1: number;
}
export interface LayingIssue {
  /**
   * gap = v řadě zůstala mezera mm, kterou povolené kusy nevyplní; bond = styčná spára je mm od spáry
   * sousední řady, požaduje se needMm; angle = styk mimo pravý úhel; mismatch = řady stýkajících se
   * běhů neleží ve stejné výšce, konec je na tupo; opening = prostup nezabírá celou řadu; fixed =
   * ručně položený kus překrývá mm jiného kusu, stěny nebo otvoru.
   */
  code: 'gap' | 'bond' | 'angle' | 'mismatch' | 'opening' | 'fixed';
  wallId: Id;
  row: number;
  mm?: number;
  needMm?: number;
  at: Vec2;
}
export interface LayingLine {
  id: Id;
  typeId: Id;
  floorId: Id;
  /** Úseky bednění za sebou ve směru kladení. */
  wallIds: Id[];
  /** Osa od začátku kladení. */
  a: Vec2;
  b: Vec2;
  lengthMm: number;
  widthMm: number;
  courses: { course: number; z0: number; z1: number }[];
}
export interface LayingProduct {
  typeId: Id;
  kind: FormBlockPiece['kind'];
  code: string;
  lengthMm: number;
  /** Položené celé kusy a dořezy. */
  full: number;
  cuts: number;
  /** Celé kusy a tvárnice spotřebované na dořezy. */
  bought: number;
}
export interface CutSource {
  n: number;
  typeId: Id;
  stage: number | null;
  /** ID dílů z téže tvárnice. */
  pieces: string[];
  leftMm: number;
}
export interface BlockLayout {
  lines: LayingLine[];
  pieces: LaidBlock[];
  issues: LayingIssue[];
  products: LayingProduct[];
  sources: CutSource[];
  /** Nezadaná pravidla typů, podle kterých se klade. */
  missing: { typeId: Id; fields: ('cuts' | 'kerfMm' | 'bondMm')[] }[];
}

const TOL = 0.5;
interface Part {
  shape: BlockWallShape;
  from: number;
  to: number;
  /** Úsek vede proti směru běhu. */
  flip: boolean;
  /** Pořadí jeho první řady v běhu. */
  first: number;
}
interface Line {
  id: Id;
  type: FormBlockType;
  floorId: Id;
  o: Vec2;
  u: Vec2;
  parts: Part[];
  z: number;
  /** Největší posun os; o tolik se může lišit průsečík od konce. */
  shift: number;
}
type Role = 'start' | 'end' | 'through';
interface Crossing {
  i: number;
  j: number;
  /** Poloha průsečíku na obou bězích a místo na každém, které zabírá druhý. */
  s: number;
  t: number;
  di: number;
  dj: number;
  square: boolean;
  key: number;
  at: Vec2;
}
interface Contact {
  i: number;
  j: number;
  s: number;
  t: number;
}
type Edge = 'free' | 'corner' | 'abut';
interface Interval {
  from: number;
  to: number;
  l: Edge;
  r: Edge;
}
interface Bit {
  x0: number;
  len: number;
  piece: FormBlockPiece;
  cut: boolean;
  fixed: boolean;
  turned?: boolean;
}
interface Seam {
  x: number;
  edge: boolean;
}
interface Filling {
  bits: Bit[];
  gaps: { x: number; mm: number }[];
  cost: Cost;
}
/** Mezery, porušená vazba, tvárnice, nevhodný konec, řezy a měkké preference. */
type Cost = [number, number, number, number, number, number];
const plus = (a: Cost, b: Cost) => a.map((v, i) => v + b[i]!) as Cost;
const less = (a: Cost, b: Cost) => {
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    if (Math.abs(d) > 1e-6) return d;
  }
  return 0;
};

const moduleH = (t: FormBlockType) => t.heightMm + t.bedJointMm;
const mainPiece = (t: FormBlockType) => t.pieces.find((x) => x.kind === 'normal')!;

/** Navazující úseky téhož typu v jedné přímce a se stejnou výškou řad. */
function linesOf(shapes: readonly BlockWallShape[]): Line[] {
  const parent = shapes.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const joins = (x: BlockWallShape, atStart: boolean) =>
    x.wall[atStart ? 'startJoin' : 'endJoin'] === 'bond';
  shapes.forEach((x, i) =>
    shapes.slice(0, i).forEach((y, k) => {
      if (x.type.id !== y.type.id || x.floorId !== y.floorId) return;
      const u = normalize(sub(x.b, x.a));
      if (Math.abs(cross(u, normalize(sub(y.b, y.a)))) > 1e-3) return;
      const steps = (x.firstMm - y.firstMm) / moduleH(x.type);
      if (Math.abs(steps - Math.round(steps)) * moduleH(x.type) > TOL) return;
      for (const xs of [true, false])
        for (const ys of [true, false]) {
          const d = sub(xs ? x.a : x.b, ys ? y.a : y.b);
          // konce se dotýkají a stěny míří od sebe
          const away =
            dot(sub(x.b, x.a), sub(y.b, y.a)) * (xs === ys ? -1 : 1) > 0 &&
            Math.hypot(d.x, d.y) <= 1;
          if (away && joins(x, xs) && joins(y, ys)) parent[root(i)] = root(k);
        }
    }),
  );
  const groups = new Map<number, BlockWallShape[]>();
  shapes.forEach((x, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), x]));
  return [...groups.values()].map((own) => {
    const [head] = own;
    const u = normalize(sub(head!.b, head!.a));
    const z = Math.min(...own.map((x) => x.firstMm));
    const raw = own.map((shape) => {
      const [p, q] = [dot(sub(shape.a, head!.a), u), dot(sub(shape.b, head!.a), u)];
      return { shape, from: Math.min(p, q), to: Math.max(p, q), flip: q < p };
    });
    const x0 = Math.min(...raw.map((v) => v.from));
    return {
      id: head!.wall.id,
      type: head!.type,
      floorId: head!.floorId,
      o: add(head!.a, scale(u, x0)),
      u,
      z,
      shift: Math.max(...own.map((x) => Math.abs(x.axis.shiftMm ?? 0))),
      parts: raw
        .map((v) => ({
          ...v,
          from: v.from - x0,
          to: v.to - x0,
          first: Math.round((v.shape.firstMm - z) / moduleH(v.shape.type)),
        }))
        .sort((a, b) => a.from - b.from),
    };
  });
}
const partsAt = (l: Line, course: number) =>
  l.parts.filter((p) => course >= p.first && course < p.first + p.shape.wall.rows);
const rowZ = (l: Line, course: number) => {
  const z0 = l.z + course * moduleH(l.type);
  return { z0, z1: z0 + l.type.heightMm };
};
const courseCount = (l: Line) => Math.max(...l.parts.map((p) => p.first + p.shape.wall.rows));
const pointAt = (l: Line, x: number) => add(l.o, scale(l.u, x));
/** Úsek, kterému místo v řadě patří; přesah za roh má nejbližší. */
const partAt = (l: Line, course: number, x: number) => {
  const gap = (p: Part) => Math.max(p.from - x, x - p.to, 0);
  return partsAt(l, course).reduce((a, b) => (gap(b) < gap(a) ? b : a));
};
const stageAt = (l: Line, course: number, x: number) => {
  const part = partAt(l, course, x);
  return blockRowStage(part.shape.wall, course - part.first + 1);
};
/** Souvislé části řady, kde úseky opravdu stojí. */
function spans(l: Line, course: number) {
  const out: { from: number; to: number; parts: Part[] }[] = [];
  for (const p of partsAt(l, course)) {
    const last = out.at(-1);
    if (last && p.from - last.to <= 1) {
      last.to = Math.max(last.to, p.to);
      last.parts.push(p);
    } else out.push({ from: p.from, to: p.to, parts: [p] });
  }
  return out;
}

function meetings(lines: readonly Line[]) {
  const crossings: Crossing[] = [];
  const contacts: Contact[] = [];
  lines.forEach((a, i) =>
    lines.slice(i + 1).forEach((b, k) => {
      const j = i + 1 + k;
      if (a.floorId !== b.floorId) return;
      const [wa, wb] = [a.type.widthMm, b.type.widthMm];
      const sin = Math.abs(cross(a.u, b.u));
      const [la, lb] = [
        Math.max(...a.parts.map((p) => p.to)),
        Math.max(...b.parts.map((p) => p.to)),
      ];
      if (sin < 0.02) {
        for (const s of [0, la])
          for (const t of [0, lb]) {
            const d = sub(pointAt(b, t), pointAt(a, s));
            if (Math.abs(dot(d, a.u)) <= 1 && Math.abs(cross(a.u, d)) < (wa + wb) / 2)
              contacts.push({ i, j, s, t });
          }
        return;
      }
      const d = sub(b.o, a.o);
      const s = cross(d, b.u) / cross(a.u, b.u);
      const t = cross(d, a.u) / cross(a.u, b.u);
      const tol = Math.max(wa, wb) / 2 + a.shift + b.shift + 1;
      if (s < -tol || s > la + tol || t < -tol || t > lb + tol) return;
      const cos = Math.abs(dot(a.u, b.u));
      const at = pointAt(a, s);
      const near = crossings.findIndex((x) => Math.hypot(x.at.x - at.x, x.at.y - at.y) <= tol);
      crossings.push({
        ...{ i, j, s, t, at },
        di: (wb / 2 + (wa / 2) * cos) / sin,
        dj: (wa / 2 + (wb / 2) * cos) / sin,
        square: cos < 0.02,
        key: near < 0 ? crossings.length : crossings[near]!.key,
      });
    }),
  );
  return { crossings, contacts };
}

/** Volné úseky řady po odečtení styků a otvorů. */
function intervalsOf(
  lines: readonly Line[],
  n: number,
  course: number,
  { crossings, contacts }: ReturnType<typeof meetings>,
  flips: ReadonlySet<number>,
  report?: (code: 'angle' | 'mismatch' | 'opening', x: number) => void,
): Interval[] {
  const line = lines[n]!;
  const { z0, z1 } = rowZ(line, course);
  const joint = line.type.headJointMm;
  /** Řada druhého běhu ve stejné výšce; false = jen se výškově překrývají. */
  const rowOf = (o: Line): number | null | false => {
    let touch = false;
    for (let c = 0; c < courseCount(o); c++) {
      const r = rowZ(o, c);
      if (!partsAt(o, c).length || r.z0 >= z1 - TOL || r.z1 <= z0 + TOL) continue;
      if (Math.abs(r.z0 - z0) <= 1 && Math.abs(r.z1 - z1) <= 1) return c;
      touch = true;
    }
    return touch ? false : null;
  };
  const roleOn = (l: Line, c: number, at: number, reach: number) => {
    for (const s of spans(l, c)) {
      if (at < s.from - reach || at > s.to + reach) continue;
      const [a, b] = [at - s.from, s.to - at];
      const role: Role = Math.min(a, b) > reach ? 'through' : a <= b ? 'start' : 'end';
      const part = role === 'start' ? s.parts[0]! : s.parts.at(-1)!;
      const butt =
        role !== 'through' &&
        part.shape.wall[(role === 'start') !== part.flip ? 'startJoin' : 'endJoin'] === 'butt';
      return { role, butt };
    }
    return null;
  };
  return spans(line, course).flatMap((s): Interval[] => {
    const own = { from: s.from, to: s.to, l: 'free' as Edge, r: 'free' as Edge };
    const holes: { from: number; to: number; edge: Edge }[] = [];
    const retreat: { from: number; to: number } = { from: -Infinity, to: Infinity };
    for (const x of contacts) {
      if (x.i !== n && x.j !== n) continue;
      const at = x.i === n ? x.s : x.t;
      const other = lines[x.i === n ? x.j : x.i]!;
      if (rowOf(other) === null) continue;
      if (Math.abs(at - s.from) <= 1) retreat.from = Math.max(retreat.from, s.from + joint / 2);
      if (Math.abs(at - s.to) <= 1) retreat.to = Math.min(retreat.to, s.to - joint / 2);
    }
    for (const x of crossings) {
      if (x.i !== n && x.j !== n) continue;
      const first = x.i === n;
      const other = lines[first ? x.j : x.i]!;
      const [at, on, d] = first ? [x.s, x.t, x.di] : [x.t, x.s, x.dj];
      const reach =
        Math.max(line.type.widthMm, other.type.widthMm) / 2 + line.shift + other.shift + 1;
      if (at < s.from - reach || at > s.to + reach) continue;
      const row = rowOf(other);
      if (row === null) continue;
      const mine = roleOn(line, course, at, reach)!;
      // v nesouhlasných výškách rozhoduje kterákoli řada, která se potká
      const rows = Array.from({ length: courseCount(other) }, (_, c) => c).filter((c) => {
        const r = rowZ(other, c);
        return r.z0 < z1 - TOL && r.z1 > z0 + TOL;
      });
      const theirs = (row === false ? rows : [row])
        .map((c) => roleOn(other, c, on, reach))
        .find(Boolean);
      if (!theirs) continue;
      if (row === false) report?.('mismatch', at);
      if (!x.square) report?.('angle', at);
      // konec, který se dotýká dalšího běhu ve směru, se chová jako průběžná stěna
      const touching = (l: number, v: number) =>
        contacts.some(
          (c) =>
            (c.i === l && Math.abs(c.s - v) <= reach) || (c.j === l && Math.abs(c.t - v) <= reach),
        );
      const through = {
        mine: mine.role === 'through' || touching(n, at),
        theirs: theirs.role === 'through' || touching(first ? x.j : x.i, on),
      };
      const parity =
        (Math.round((z0 - lines[x.i]!.z) / moduleH(lines[x.i]!.type)) +
          (flips.has(x.key) ? 1 : 0)) %
        2;
      const turn = first === (parity === 0);
      // ve šikmém rohu ustoupí oba konce a roh zůstane k dořešení
      const open = !x.square && !through.mine && !through.theirs;
      const owner =
        row === false || !x.square
          ? !open && (through.mine === through.theirs ? first : through.mine)
          : through.mine && through.theirs
            ? turn
            : through.mine
              ? theirs.butt || parity === 0
              : through.theirs
                ? !mine.butt && parity === 1
                : mine.butt !== theirs.butt
                  ? theirs.butt
                  : mine.butt
                    ? first
                    : turn;
      if (owner) {
        if (through.mine) continue;
        // konec sahá přesně k vnějšímu líci druhé stěny
        if (mine.role === 'start') [own.from, own.l] = [at - d, 'corner'];
        else [own.to, own.r] = [at + d, 'corner'];
      } else if (mine.role === 'through') holes.push({ from: at - d, to: at + d, edge: 'abut' });
      else if (mine.role === 'start') retreat.from = Math.max(retreat.from, at + d + joint);
      else retreat.to = Math.min(retreat.to, at - d - joint);
    }
    if (retreat.from > -Infinity) [own.from, own.l] = [retreat.from, 'abut'];
    if (retreat.to < Infinity) [own.to, own.r] = [retreat.to, 'abut'];
    for (const p of s.parts)
      for (const o of p.shape.wall.openings) {
        if (o.bottomMm >= z1 - TOL || o.topMm <= z0 + TOL) continue;
        const [from, to] = p.flip
          ? [p.to - o.toMm, p.to - o.fromMm]
          : [p.from + o.fromMm, p.from + o.toMm];
        if (o.bottomMm <= z0 + 1 && o.topMm >= z1 - 1) holes.push({ from, to, edge: 'free' });
        else report?.('opening', (from + to) / 2);
      }
    return holes
      .sort((a, b) => a.from - b.from)
      .reduce<Interval[]>(
        (list, h) =>
          list.flatMap((v) => {
            const gap = h.edge === 'abut' ? joint : 0;
            if (h.to + gap <= v.from || h.from - gap >= v.to) return [v];
            return [
              { ...v, to: h.from - gap, r: h.edge },
              { ...v, from: h.to + gap, l: h.edge },
            ].filter((x) => x.to - x.from > TOL);
          }),
        [own],
      )
      .filter((v) => v.to - v.from > TOL);
  });
}

const cutAllowed = (t: FormBlockType, len: number) => {
  const { cuts, cutAtMm, minCutMm } = t.laying;
  const { lengthMm } = mainPiece(t);
  if (len < Math.max(1, minCutMm ?? 0) - 1e-6 || len >= lengthMm - TOL) return false;
  if (cuts === 'any') return true;
  return (
    cuts === 'marked' &&
    cutAtMm.some((at) => Math.abs(at - len) <= TOL || Math.abs(lengthMm - at - len) <= TOL)
  );
};

/** Všechny rozumné skladby volného úseku. `seams` jsou spáry řady pod ním. */
function fillings(
  t: FormBlockType,
  v: Interval,
  seams: readonly Seam[],
  start: number | null,
): Filling[] {
  const j = t.headJointMm;
  const main = mainPiece(t);
  const L = main.lengthMm;
  const D = v.to - v.from;
  const { kerfMm, bondMm } = t.laying;
  const halves = t.pieces.filter((x) => x.kind === 'half');
  type Item = Pick<Bit, 'len' | 'piece' | 'cut'>;
  const whole = (piece: FormBlockPiece): Item => ({ len: piece.lengthMm, piece, cut: false });
  /** Kus zadané délky: celý, vyráběný poloviční, nebo povolený dořez. */
  const piece = (len: number): Item | null => {
    if (Math.abs(len - L) <= TOL) return whole(main);
    const half = halves.find((x) => Math.abs(x.lengthMm - len) <= TOL);
    return half ? whole(half) : cutAllowed(t, len) ? { len, piece: main, cut: true } : null;
  };
  const marked = t.laying.cuts === 'marked' ? t.laying.cutAtMm.flatMap((a) => [a, L - a]) : [];
  const short = [...new Set([...halves.map((x) => x.lengthMm), ...marked])];
  const run = (first: Item[], rest: number): { items: Item[]; gap: number } => {
    const items = [...first];
    let left = rest;
    while (left >= L - TOL) {
      items.push(whole(main));
      left -= L + j;
    }
    // zbylo přesně na spáru nebo nic
    if (left <= TOL) return { items, gap: 0 };
    const last = piece(left);
    if (last) return { items: [...items, last], gap: 0 };
    // krátký zbytek se rozdělí s posledním celým kusem na dva dořezy
    if (items.length > first.length) {
      const sum = left + L;
      const pairs = [sum / 2, Math.round(sum / 2), ...short, ...short.map((x) => sum - x)];
      for (const a of pairs) {
        const [x, y] = [piece(a), piece(sum - a)];
        if (x && y) return { items: [...items.slice(0, -1), x, y], gap: 0 };
      }
    }
    return { items, gap: left };
  };
  const firsts = () => {
    const rest = (D + j) % (L + j);
    const r = rest <= TOL ? 0 : rest - j;
    const out = [L, ...short, L / 2, r, (L + r) / 2, L - r];
    for (const { x } of seams.filter((s) => s.x > v.from - L && s.x < v.from + 2 * L).slice(0, 4))
      for (const by of [bondMm ?? L / 2, L / 2])
        for (const sign of [1, -1]) {
          const c = (x - v.from - j / 2 + sign * by) % (L + j);
          out.push(c < 0 ? c + L + j : c);
        }
    return [...new Set(out.map((x) => (Math.abs(x - Math.round(x)) < 0.01 ? Math.round(x) : x)))];
  };
  const ends = (edge: Edge) => [
    null,
    ...t.pieces.filter((x) => x.kind === (edge === 'corner' ? 'corner' : 'end') && edge !== 'abut'),
  ];
  const out: Filling[] = [];
  const seen = new Set<string>();
  const push = (items: Item[], gap: number, gapFirst: boolean) => {
    const key = `${items.map((x) => `${x.piece.kind}${x.piece.code}${x.len.toFixed(1)}`)}/${gap.toFixed(1)}/${gap ? gapFirst : ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    let x = v.from + (gap && gapFirst ? gap + j : 0);
    const bits = items.map((item): Bit => {
      const bit = { ...item, x0: x, fixed: false };
      x += item.len + j;
      return bit;
    });
    const cuts = items.filter((i) => i.cut);
    const blocks =
      items.length -
      cuts.length +
      cuts.reduce((s, c) => s + (kerfMm === null ? 1 : (c.len + kerfMm / 2) / L), 0);
    // koncový nebo rohový kus z rodiny patří na svůj konec
    const wrong =
      Number(ends(v.l).length > 1 && !ends(v.l).includes(items[0]?.piece ?? null)) +
      Number(ends(v.r).length > 1 && !ends(v.r).includes(items.at(-1)?.piece ?? null));
    const cornerCut =
      Number(v.l === 'corner' && !!items[0]?.cut) + Number(v.r === 'corner' && !!items.at(-1)?.cut);
    const tiny = cuts.reduce((s, c) => s + Math.max(0, L / 4 - c.len) / L, 0);
    out.push({
      bits,
      gaps: gap ? [{ x: gapFirst ? v.from + gap / 2 : v.to - gap / 2, mm: gap }] : [],
      cost: [gap ? 1 : 0, 0, blocks, wrong + cornerCut, cuts.length, tiny],
    });
  };
  for (const mirrored of start === null ? [false, true] : [false]) {
    const [el, er] = mirrored ? [v.r, v.l] : [v.l, v.r];
    for (const a of ends(el))
      for (const b of ends(er)) {
        const head = a ? [whole(a)] : [];
        const used = (a ? a.lengthMm + j : 0) + (b ? b.lengthMm + j : 0);
        const D1 = D - used;
        if (D1 < -j - TOL) continue;
        for (const c of start !== null && !a ? [start] : firsts()) {
          const p = piece(c);
          if (!p || p.len > D1 + TOL) {
            if (c !== L && start === null) continue;
            const { items, gap } = run(head, D1);
            const all = b ? [...items, whole(b)] : items;
            push(mirrored ? all.reverse() : all, gap, mirrored);
            continue;
          }
          const { items, gap } = run([...head, p], D1 - p.len - j);
          // mezera před koncovým kusem zůstane u konce, kus se posune k ní
          const all = b && !gap ? [...items, whole(b)] : items;
          if (b && gap) continue;
          push(mirrored ? [...all].reverse() : all, gap, mirrored);
        }
      }
  }
  if (!out.length)
    out.push({ bits: [], gaps: [{ x: (v.from + v.to) / 2, mm: D }], cost: [1, 0, 0, 0, 0, 0] });
  return out;
}

const seamsOf = (bits: readonly Bit[], intervals: readonly Interval[], j: number): Seam[] => {
  const out: Seam[] = intervals.flatMap((v) => [
    ...(v.l === 'abut' ? [{ x: v.from - j / 2, edge: true }] : []),
    ...(v.r === 'abut' ? [{ x: v.to + j / 2, edge: true }] : []),
  ]);
  const sorted = [...bits].sort((a, b) => a.x0 - b.x0);
  sorted.slice(1).forEach((b, i) => {
    const a = sorted[i]!;
    if (Math.abs(b.x0 - a.x0 - a.len - j) <= TOL) out.push({ x: b.x0 - j / 2, edge: false });
  });
  return out.sort((a, b) => a.x - b.x);
};
/** Nejbližší spára sousední řady; konec u téže stěny v obou řadách se nepočítá. */
function nearest(s: Seam, other: readonly Seam[]) {
  // spáry jsou seřazené: stačí první vyhovující na každou stranu
  let [low, high] = [0, other.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (other[mid]!.x < s.x) low = mid + 1;
    else high = mid;
  }
  const fits = (o: Seam) => !(s.edge && o.edge);
  let right = low;
  while (right < other.length && !fits(other[right]!)) right++;
  let left = low - 1;
  while (left >= 0 && !fits(other[left]!)) left--;
  return Math.min(
    right < other.length ? other[right]!.x - s.x : Infinity,
    left >= 0 ? s.x - other[left]!.x : Infinity,
  );
}
function bondCost(t: FormBlockType, own: readonly Seam[], prev: readonly Seam[]): Cost {
  const need = t.laying.bondMm ?? 1;
  const L = mainPiece(t).lengthMm;
  let [bad, soft] = [0, 0];
  for (const s of own) {
    const d = nearest(s, prev);
    if (d < need - TOL) bad++;
    soft += Math.max(0, L / 2 - d) / L;
  }
  return [0, bad, 0, 0, 0, t.laying.bondMm === null ? soft : soft / 1000];
}

interface Row {
  course: number;
  intervals: Interval[];
  bits: Bit[];
  gaps: { x: number; mm: number }[];
}
interface State {
  rows: Row[];
  seams: Seam[];
  cost: Cost;
}
/** Zamčené kusy řady a místa, která na ně zbývají. */
function fixedAt(l: Line, course: number) {
  return partsAt(l, course)
    .flatMap((p) =>
      p.shape.wall.fixed
        .filter((f) => f.row === course - p.first + 1)
        .map((f): Bit => {
          const main =
            l.type.pieces.find((x) => x.kind === f.kind && x.code === f.code) ??
            l.type.pieces.find((x) => x.kind === f.kind) ??
            mainPiece(l.type);
          return {
            x0: p.flip ? p.to - f.atMm - f.lengthMm : p.from + f.atMm,
            len: f.lengthMm,
            piece: main,
            cut: f.lengthMm < main.lengthMm - TOL,
            fixed: true,
            ...(f.turned && { turned: true }),
          };
        }),
    )
    .sort((a, b) => a.x0 - b.x0);
}
function freeOf(v: Interval, fixed: readonly Bit[], j: number) {
  const gaps: { x: number; mm: number }[] = [];
  let list = [v];
  for (const f of fixed)
    list = list.flatMap((x) => {
      const [a, b] = [f.x0, f.x0 + f.len];
      if (b <= x.from + TOL || a >= x.to - TOL) return [x];
      return [
        { ...x, to: a - j, r: 'abut' as Edge, space: a - x.from },
        { ...x, from: b + j, l: 'abut' as Edge, space: x.to - b },
      ].flatMap(({ space, ...y }) => {
        if (y.to - y.from > TOL) return [y];
        if (space > TOL && Math.abs(space - j) > TOL)
          gaps.push({ x: y.r === 'abut' ? x.from : x.to, mm: space });
        return [];
      });
    });
  return { list, gaps };
}

const BEAM = 8;
function layLine(l: Line, intervalsAt: (course: number) => Interval[]): State[] {
  const j = l.type.headJointMm;
  let states: State[] = [{ rows: [], seams: [], cost: [0, 0, 0, 0, 0, 0] }];
  for (let course = 0; course < courseCount(l); course++) {
    const intervals = intervalsAt(course);
    const fixed = fixedAt(l, course);
    const free = intervals.map((v) => freeOf(v, fixed, j));
    const next: State[] = [];
    const starts = partsAt(l, course).flatMap((p) =>
      p.shape.wall.starts
        .filter((s) => s.row === course - p.first + 1)
        .map((s) => ({ x: p.flip ? p.to : p.from, flip: p.flip, len: s.lengthMm })),
    );
    for (const state of states) {
      let list: { bits: Bit[]; gaps: Row['gaps']; cost: Cost }[] = [
        { bits: [], gaps: free.flatMap((x) => x.gaps), cost: [0, 0, 0, 0, 0, 0] },
      ];
      for (const v of free.flatMap((x) => x.list)) {
        const start = starts.find(
          (s) => !s.flip && Math.abs(s.x - v.from) <= l.type.widthMm + l.shift + j,
        );
        const options = fillings(l.type, v, state.seams, start?.len ?? null)
          .map((o) => ({
            ...o,
            cost: plus(o.cost, bondCost(l.type, seamsOf(o.bits, [], j), state.seams)),
          }))
          .sort((a, b) => less(a.cost, b.cost))
          .slice(0, BEAM);
        list = list
          .flatMap((x) =>
            options.map((o) => ({
              bits: [...x.bits, ...o.bits],
              gaps: [...x.gaps, ...o.gaps],
              cost: plus(x.cost, o.cost),
            })),
          )
          .sort((a, b) => less(a.cost, b.cost))
          .slice(0, BEAM);
      }
      for (const x of list) {
        const bits = [...x.bits, ...fixed].sort((a, b) => a.x0 - b.x0);
        const seams = seamsOf(bits, intervals, j);
        // spáry u stěn a zamčených kusů se do volných úseků nevešly
        const [, bond, , , , soft] = bondCost(l.type, seams, state.seams);
        const cost: Cost = [...x.cost];
        cost[1] = bond;
        cost[5] += soft;
        next.push({
          rows: [...state.rows, { course, intervals, bits, gaps: x.gaps }],
          seams,
          cost: plus(state.cost, cost),
        });
      }
    }
    states = next.sort((a, b) => less(a.cost, b.cost)).slice(0, BEAM);
  }
  return states;
}
/** Dořezy s čelem, na které navazuje soused. */
function needs(l: Line, rows: readonly Row[]): CutNeed[] {
  const j = l.type.headJointMm;
  return rows.flatMap((r) =>
    r.bits.flatMap((b, i) => {
      if (!b.cut) return [];
      const left = i > 0 && Math.abs(r.bits[i - 1]!.x0 + r.bits[i - 1]!.len + j - b.x0) <= TOL;
      const next = r.bits[i + 1];
      const right = !!next && Math.abs(next.x0 - b.x0 - b.len - j) <= TOL;
      return [
        {
          wallId: l.id,
          row: r.course,
          w: b.len,
          from: null,
          end: left === right ? null : left ? ('left' as const) : ('right' as const),
        },
      ];
    }),
  );
}
const share = (t: FormBlockType, cuts: readonly CutNeed[], length: number) =>
  t.laying.kerfMm === null
    ? cuts.map((c) => ({ pieces: [c], leftMm: length - c.w }))
    : shareCuts(cuts, length, { kerfMm: t.laying.kerfMm, profiled: true });
/** Celé kusy a tvárnice na dořezy celého návrhu; zbytky se sdílejí v typu a etapě. */
function bought(lines: readonly Line[], states: readonly State[]) {
  const pools = new Map<string, { type: FormBlockType; cuts: CutNeed[] }>();
  let full = 0;
  lines.forEach((l, n) => {
    for (const r of states[n]!.rows) {
      const cuts = needs(l, [r]);
      full += r.bits.length - cuts.length;
      const at = r.bits.filter((b) => b.cut);
      cuts.forEach((c, i) => {
        const key = `${l.type.id}/${stageAt(l, r.course, at[i]!.x0 + c.w / 2)}`;
        const pool = pools.get(key) ?? { type: l.type, cuts: [] };
        pool.cuts.push(c);
        pools.set(key, pool);
      });
    }
  });
  return [...pools.values()].reduce(
    (n, x) => n + share(x.type, x.cuts, mainPiece(x.type).lengthMm).length,
    full,
  );
}

const INPUTS = ['foundation', 'floors', 'floorOrder', 'walls', 'wallNodes', 'rooms'] as const;
let last: { project: Project; result: BlockLayout } | undefined;
/** Kladečský plán ztraceného bednění. Zamčené kusy zůstávají, počítají se jen volná místa. */
export function blockLayout(p: Project): BlockLayout {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = layBlocks(foundationTakeoff(p).blockWalls);
  last = { project: p, result };
  return result;
}

export function layBlocks(shapes: readonly BlockWallShape[]): BlockLayout {
  const lines = linesOf(shapes);
  const meet = meetings(lines);
  const memo = new Map<string, State[]>();
  const solve = (n: number, flips: ReadonlySet<number>) => {
    const keys = new Set(
      meet.crossings.flatMap((x) => ((x.i === n || x.j === n) && flips.has(x.key) ? [x.key] : [])),
    );
    const id = `${n}:${[...keys].sort((a, b) => a - b)}`;
    let state = memo.get(id);
    if (!state) {
      state = layLine(lines[n]!, (course) => intervalsOf(lines, n, course, meet, keys));
      memo.set(id, state);
    }
    return state;
  };
  const total = (flips: ReadonlySet<number>, of: readonly number[]) =>
    of.map((n) => solve(n, flips)[0]!.cost).reduce(plus, [0, 0, 0, 0, 0, 0]);
  // styky se řeší společně: zkusí se prohodit, která stěna prochází první řadou
  let flips: ReadonlySet<number> = new Set();
  const keys = [...new Set(meet.crossings.map((x) => x.key))];
  for (let pass = 0; pass < 2; pass++) {
    let better = false;
    for (const key of keys) {
      const touched = [
        ...new Set(meet.crossings.flatMap((x) => (x.key === key ? [x.i, x.j] : []))),
      ];
      const other = new Set(flips);
      if (!other.delete(key)) other.add(key);
      if (less(total(other, touched), total(flips, touched)) < 0) {
        flips = other;
        better = true;
      }
    }
    if (!better) break;
  }

  // mezi stejně dobrými vazbami rozhodne skutečný počet tvárnic za celý návrh
  const chosen = lines.map((_, n) => solve(n, flips)[0]!);
  let count = bought(lines, chosen);
  lines.forEach((_, n) => {
    const best = chosen[n]!;
    for (const s of solve(n, flips)) {
      if (s.cost[0] !== best.cost[0] || s.cost[1] !== best.cost[1]) continue;
      const other = bought(
        lines,
        chosen.map((x, i) => (i === n ? s : x)),
      );
      if (other < count) [chosen[n], count] = [s, other];
    }
  });

  const pieces: LaidBlock[] = [];
  const issues: LayingIssue[] = [];
  const cuts = new Map<
    string,
    { type: FormBlockType; stage: number | null; need: CutNeed; piece: LaidBlock }[]
  >();
  lines.forEach((l, n) => {
    const state = chosen[n]!;
    const j = l.type.headJointMm;
    const place = (course: number, x: number) => {
      const part = partAt(l, course, x);
      return {
        wallId: part.shape.wall.id,
        row: course - part.first + 1,
        at: pointAt(l, x),
      };
    };
    const half = scale(perpLeft(l.u), l.type.widthMm / 2);
    let prev: Seam[] = [];
    for (const r of state.rows) {
      const { z0, z1 } = rowZ(l, r.course);
      const seen = new Set<string>();
      intervalsOf(lines, n, r.course, meet, flips, (code, x) => {
        // styk hlásí jen první z obou běhů
        const both =
          code !== 'opening' && meet.crossings.some((c) => c.j === n && Math.abs(c.t - x) < TOL);
        const key = `${code}:${x.toFixed(0)}`;
        if (both || seen.has(key)) return;
        seen.add(key);
        issues.push({ code, ...place(r.course, x) });
      });
      for (const g of r.gaps) issues.push({ code: 'gap', mm: g.mm, ...place(r.course, g.x) });
      r.bits.forEach((b, i) => {
        const x1 = b.x0 + b.len;
        const before = r.bits[i - 1];
        if (b.fixed || before?.fixed) {
          const over = before ? before.x0 + before.len - b.x0 : 0;
          if (over > TOL) issues.push({ code: 'fixed', mm: over, ...place(r.course, b.x0) });
        }
        if (b.fixed) {
          const inside = r.intervals.reduce(
            (s, v) => s + Math.max(0, Math.min(v.to, x1) - Math.max(v.from, b.x0)),
            0,
          );
          if (b.len - inside > TOL)
            issues.push({ code: 'fixed', mm: b.len - inside, ...place(r.course, (b.x0 + x1) / 2) });
        }
      });
      const seams = seamsOf(r.bits, r.intervals, j);
      const need = l.type.laying.bondMm ?? 1;
      for (const s of seams) {
        const mm = nearest(s, prev);
        if (mm < need - TOL)
          issues.push({
            code: 'bond',
            mm,
            ...(l.type.laying.bondMm !== null && { needMm: need }),
            ...place(r.course, s.x),
          });
      }
      prev = seams;
      const needed = needs(l, [r]);
      let k = 0;
      r.bits.forEach((b, i) => {
        const x1 = b.x0 + b.len;
        const part = partAt(l, r.course, (b.x0 + x1) / 2);
        const { wall }: { wall: FormBlockWall } = part.shape;
        const need = b.cut ? needed[k++]! : null;
        const at = (x: number, side: number) => add(pointAt(l, x), scale(half, side));
        const piece: LaidBlock = {
          id: `${l.id}:${r.course}:${i}`,
          wallId: wall.id,
          typeId: l.type.id,
          lineId: l.id,
          row: r.course - part.first + 1,
          course: r.course,
          x0: b.x0,
          x1,
          atMm: part.flip ? part.to - x1 : b.x0 - part.from,
          lengthMm: b.len,
          kind: b.piece.kind,
          code: b.piece.code,
          cut: b.cut,
          end: need?.end ?? null,
          fixed: b.fixed,
          turned: !!b.turned,
          source: null,
          stage: blockRowStage(wall, r.course - part.first + 1),
          detail: part.shape.wall.openings.some((o) => {
            if (o.bottomMm >= z1 - TOL || o.topMm <= z0 + TOL) return false;
            const [from, to] = part.flip
              ? [part.to - o.toMm, part.to - o.fromMm]
              : [part.from + o.fromMm, part.from + o.toMm];
            return from < x1 - TOL && to > b.x0 + TOL;
          }),
          polygon: [at(b.x0, -1), at(x1, -1), at(x1, 1), at(b.x0, 1)],
          z0,
          z1,
        };
        pieces.push(piece);
        if (need) {
          // zbytky se sdílejí jen u téhož výrobku a v téže etapě
          const key = `${l.type.id}/${b.piece.kind}/${b.piece.code}/${b.piece.lengthMm}/${piece.stage}`;
          cuts.set(key, [
            ...(cuts.get(key) ?? []),
            { type: l.type, stage: piece.stage, need, piece },
          ]);
        }
      });
    }
  });

  const products = new Map<string, LayingProduct>();
  const lengthOf = (x: LaidBlock) => {
    const t = lines.find((l) => l.id === x.lineId)!.type;
    return (t.pieces.find((v) => v.kind === x.kind && v.code === x.code) ?? mainPiece(t)).lengthMm;
  };
  const productOf = (x: LaidBlock) => {
    const lengthMm = lengthOf(x);
    const key = `${x.typeId}/${x.kind}/${x.code}/${lengthMm}`;
    const old = products.get(key);
    if (old) return old;
    const { typeId, kind, code } = x;
    const made = { typeId, kind, code, lengthMm, full: 0, cuts: 0, bought: 0 };
    products.set(key, made);
    return made;
  };
  for (const x of pieces) {
    const own = productOf(x);
    if (x.cut) own.cuts++;
    else {
      own.full++;
      own.bought++;
    }
  }
  const sources: CutSource[] = [];
  for (const list of cuts.values()) {
    const { type, stage } = list[0]!;
    const byNeed = new Map(list.map((x) => [x.need, x.piece]));
    for (const block of share(
      type,
      list.map((x) => x.need),
      lengthOf(list[0]!.piece),
    )) {
      const own = block.pieces.map((x) => byNeed.get(x)!);
      const n = sources.length + 1;
      for (const x of own) x.source = n;
      productOf(own[0]!).bought++;
      sources.push({
        n,
        typeId: type.id,
        stage,
        pieces: own.map((x) => x.id),
        leftMm: block.leftMm,
      });
    }
  }
  const types = [...new Map(lines.map((l) => [l.type.id, l.type])).values()];
  return {
    lines: lines.map((l) => {
      const lengthMm = Math.max(...l.parts.map((x) => x.to));
      return {
        id: l.id,
        typeId: l.type.id,
        floorId: l.floorId,
        wallIds: l.parts.map((x) => x.shape.wall.id),
        a: l.o,
        b: pointAt(l, lengthMm),
        lengthMm,
        widthMm: l.type.widthMm,
        courses: Array.from({ length: courseCount(l) }, (_, course) => ({
          course,
          ...rowZ(l, course),
        })),
      };
    }),
    pieces,
    issues,
    products: [...products.values()],
    sources,
    missing: types.flatMap((t) => {
      const fields = (['cuts', 'kerfMm', 'bondMm'] as const).filter((k) => t.laying[k] === null);
      return fields.length ? [{ typeId: t.id, fields }] : [];
    }),
  };
}
