import {
  type Id,
  type PipeEndMark,
  type PipeEndSpec,
  type PipePart,
  type PipeProduct,
  type PipeProfile,
  type PipeRun,
  type PipeTarget,
  type Pipework,
  type Point,
  type Project,
  effectiveRouteNodes,
  isPipeStick,
} from '@ed/core';
import { applyPlacement } from './calibration';

export type V3 = [number, number, number];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3) => Math.hypot(...a);
const unit = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const rad = (deg: number) => (deg * Math.PI) / 180;
/** Otočí vektor kolem jednotkové osy. */
function turn(v: V3, axis: V3, deg: number): V3 {
  const [c, s] = [Math.cos(rad(deg)), Math.sin(rad(deg))];
  const k = dot(axis, v) * (1 - c);
  const w = cross(axis, v);
  return [
    v[0] * c + w[0] * s + axis[0] * k,
    v[1] * c + w[1] * s + axis[1] * k,
    v[2] * c + w[2] * s + axis[2] * k,
  ];
}
/** Složka vektoru kolmá na směr; když žádná není, libovolná kolmice. */
function upright(up: V3, dir: V3): V3 {
  const v = add(up, dir, -dot(up, dir));
  if (len(v) > 1e-6) return unit(v);
  return unit(cross(dir, Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
}

export interface LocalEnd {
  spec: PipeEndSpec;
  /** Čelo hrdla nebo hladkého konce; u stavební délky rovina, kde bude čelo protikusu. */
  at: V3;
  dir: V3;
}
/** Které rozměry výrobku chybí, aby šlo díl přesně umístit. */
export type PipeProductGap = 'length' | 'angle' | 'z' | 'depth' | 'od' | 'wall';
/** Konce dílu v jeho vlastních osách. Chybějící rozměr se bere jako nula a ohlásí se. */
export function pipeLocalEnds(
  x: PipeProduct,
  part: Pick<PipePart, 'trimMm' | 'plainMm'> = { trimMm: 0, plainMm: null },
): { ends: LocalEnd[]; gaps: PipeProductGap[] } {
  const gaps = new Set<PipeProductGap>();
  const need = (v: number | null, gap: PipeProductGap) => {
    if (v === null) gaps.add(gap);
    return v ?? 0;
  };
  const { dims } = x;
  const end = (i: number, at: V3, dir: V3): LocalEnd => ({ spec: x.ends[i]!, at, dir });
  const along = (dir: V3, mm: number): V3 => [dir[0] * mm, dir[1] * mm, dir[2] * mm];
  const back: V3 = [-1, 0, 0];
  const ahead: V3 = [1, 0, 0];
  if (x.family === 'other' || x.family === 'chamber')
    return {
      gaps: [],
      ends: x.ends.map((e, i) => {
        const v = e.at!;
        const c = Math.cos(rad(v.riseDeg));
        return end(
          i,
          [v.x, v.y, v.z],
          [
            c * Math.cos(rad(v.azimuthDeg)),
            c * Math.sin(rad(v.azimuthDeg)),
            Math.sin(rad(v.riseDeg)),
          ],
        );
      }),
    };
  const { family } = x;
  if (family === 'elbow' || family === 'branch' || family === 'double') {
    const a = rad(need(dims.angleDeg, 'angle'));
    const side: V3 = [Math.cos(a), Math.sin(a), 0];
    const other: V3 = [side[0], -side[1], 0];
    const z = (v: number | null) => need(v, 'z');
    const ends = [end(0, along(back, z(dims.z0Mm)), back)];
    if (family === 'elbow') ends.push(end(1, along(side, z(dims.z1Mm)), side));
    else {
      ends.push(end(1, along(ahead, z(dims.z1Mm)), ahead), end(2, along(side, z(dims.z2Mm)), side));
      if (family === 'double') ends.push(end(3, along(other, z(dims.z2Mm)), other));
    }
    return { ends, gaps: [...gaps] };
  }
  if (part.plainMm !== null && isPipeStick(family)) {
    // kus bez hrdla má na obou stranách hladký konec
    const plain = { ...(x.ends.find((e) => e.joint === 'spigot') ?? x.ends[0]!) };
    const spec: PipeEndSpec = { ...plain, joint: 'spigot' };
    return {
      gaps: [],
      ends: [
        { spec, at: [0, 0, 0], dir: back },
        { spec, at: [part.plainMm, 0, 0], dir: ahead },
      ],
    };
  }
  const length = need(dims.lengthMm, 'length') - (isPipeStick(family) ? part.trimMm : 0);
  const ends = [end(0, [0, 0, 0], back)];
  if (x.ends.length > 1) ends.push(end(1, [length, 0, dims.offsetMm], ahead));
  return { ends, gaps: [...gaps] };
}

export type PipeIssueCode =
  /** Volný konec nemá určené, co s ním bude. */
  | 'open'
  /** Rozměr výrobku chybí, poloha je orientační. */
  | 'dims'
  /** Hloubka hrdla není známá, délku nejde přesně nařezat. */
  | 'depth'
  /** Začátek sestavy nemá uvedený typ spoje. */
  | 'startEnd'
  | 'joint'
  | 'profile'
  /** Výrobek není určený pro tento účel. */
  | 'use'
  | 'backfall'
  | 'lowSlope'
  /** Vnitřní průměr se po toku zmenšuje. */
  | 'narrower'
  /** Boční větev ústí proti toku. */
  | 'against'
  /** Žádný konec není určený jako odtok. */
  | 'noOutlet'
  | 'target'
  | 'targetGone'
  | 'targetProfile'
  | 'trim';
export interface PipeIssue {
  code: PipeIssueCode;
  runId: Id;
  partId: Id | null;
  end: number | null;
  at: V3;
  value?: number;
  limit?: number;
  /** Chybějící délka ve směru konce, stranové vybočení a výška do cíle. */
  gap?: { alongMm: number; sideMm: number; upMm: number };
}
export interface PlacedPipeEnd {
  index: number;
  spec: PipeEndSpec;
  profile: PipeProfile | null;
  /** Souřadnice podlaží sestavy, výška nad ±0 v ose. */
  at: V3;
  /** Směr ven z dílu a jeho „nahoru“, od kterého se počítá natočení. */
  dir: V3;
  up: V3;
  odMm: number | null;
  boreMm: number | null;
  /** Zasunutí ve spoji; null = neznámá hloubka hrdla. */
  insertMm: number | null;
  invertMm: number | null;
  mate: { partId: Id; end: number } | null;
  /** První spoj sestavy. */
  start: boolean;
  mark: PipeEndMark | null;
}
export interface PlacedPipe {
  part: PipePart;
  product: PipeProduct;
  mark: string;
  ends: PlacedPipeEnd[];
  /** Konec, kterým z dílu odtéká; null = odtok není určený. */
  downEnd: number | null;
  /** Spád po toku mezi dny v %; null u svislých dílů nebo bez údajů. */
  slopePct: number | null;
  /** Rozdíl výšky dna na dílu po toku, mm. */
  fallMm: number | null;
  /** Skutečná délka kusu včetně hrdla; null = neznámá. */
  lengthMm: number | null;
  /** O kolik díl prodloužil trasu mezi čely spojů. */
  gainMm: number;
}
export interface PipeAssembly {
  run: PipeRun;
  mark: string;
  parts: PlacedPipe[];
  /** Konce bez dalšího dílu. */
  ends: { partId: Id; end: number }[];
  issues: PipeIssue[];
}
/** Pořadí průchodu sestavou od kořene. Čísla konců pro montáž začínají jedničkou. */
export function pipeMountSteps(all: PipeAssembly[], runId?: Id) {
  const marks = new Map(all.flatMap((a) => a.parts.map((x) => [x.part.id, x.mark] as const)));
  return all
    .filter((a) => !runId || a.run.id === runId)
    .flatMap((a) =>
      a.parts.map((piece, i) => {
        const { own, on } = piece.part;
        return {
          piece,
          installation: {
            step: i + 1,
            runId: a.run.id,
            from: a.run.from,
            parentMark: on ? (marks.get(on.partId) ?? null) : null,
            parentEndNumber: on ? on.end + 1 : null,
            ownEndNumber: own + 1,
            source: piece.part.from,
            sourceMark:
              piece.part.from?.kind === 'part' ? (marks.get(piece.part.from.id) ?? null) : null,
          },
        };
      }),
    );
}

/** Zasunutí hladkého konce do hrdla: hloubka bez předepsané vůle. */
export function pipeInsertion(
  profile: PipeProfile | null,
  socket: PipeEndSpec,
  spigotLaid: boolean,
): number | null {
  if (spigotLaid) return 0;
  const depth = socket.depthMm ?? profile?.depthMm ?? null;
  return depth === null ? null : depth - (profile?.gapMm ?? 0);
}
const boreOf = (x: PipeProfile | null | undefined) =>
  x?.odMm && x.wallMm ? x.odMm - 2 * x.wallMm : null;

/** Směr a „nahoru“ začátku sestavy. */
export function pipeStartFrame({ start }: Pick<PipeRun, 'start'>): { dir: V3; up: V3 } {
  const flat: V3 = [Math.cos(rad(start.azimuthDeg)), Math.sin(rad(start.azimuthDeg)), 0];
  if (start.risePct === null) return { dir: [0, 0, start.vertical === 'down' ? -1 : 1], up: flat };
  const dir = unit([flat[0], flat[1], start.risePct / 100]);
  return { dir, up: upright([0, 0, 1], dir) };
}

export interface PipeMate {
  at: V3;
  dir: V3;
  up: V3;
  spec: Pick<PipeEndSpec, 'joint' | 'profileId' | 'depthMm'> | null;
  /** Hladký konec udaný stavební délkou, čelo protikusu je přímo v něm. */
  laid: boolean;
}
/** Umístí díl na konec předchozího; vrací konce ve stejných osách. */
export function placePipe(
  product: PipeProduct,
  part: Pick<PipePart, 'own' | 'rollDeg' | 'trimMm' | 'plainMm'>,
  on: PipeMate,
  profiles: ReadonlyMap<Id, PipeProfile>,
): {
  ends: { spec: PipeEndSpec; at: V3; dir: V3; up: V3; laid: boolean }[];
  insertMm: number | null;
} {
  const { ends } = pipeLocalEnds(product, part);
  const own = ends[part.own] ?? ends[0]!;
  const laid = (e: PipeEndSpec) =>
    e.joint === 'spigot' && product.dims.lengthKind === 'laid' && part.plainMm === null;
  const mine: Pick<PipeEndSpec, 'joint' | 'profileId' | 'depthMm'> = own.spec;
  const socket = on.spec?.joint === 'socket' ? on.spec : mine.joint === 'socket' ? mine : null;
  const insertMm =
    on.spec && socket
      ? pipeInsertion(
          profiles.get(socket.profileId) ?? null,
          socket as PipeEndSpec,
          socket === mine ? on.laid : laid(own.spec),
        )
      : null;
  const back: V3 = [-on.dir[0], -on.dir[1], -on.dir[2]];
  const up = turn(on.up, on.dir, part.rollDeg);
  // osy dílu: vlastní konec míří proti předchozímu, jeho „nahoru“ do natočeného směru
  const frame = (d: V3, u: V3): [V3, V3, V3] => [d, u, cross(d, u)];
  const from = frame(own.dir, upright([0, 0, 1], own.dir));
  const to = frame(back, up);
  const spin = (v: V3): V3 => {
    const [a, b, c] = from.map((axis) => dot(axis, v)) as V3;
    return add(add([to[0][0] * a, to[0][1] * a, to[0][2] * a], to[1], b), to[2], c);
  };
  const face = add(on.at, on.dir, -(insertMm ?? 0));
  return {
    insertMm,
    ends: ends.map((e) => ({
      spec: e.spec,
      at: add(face, spin([e.at[0] - own.at[0], e.at[1] - own.at[1], e.at[2] - own.at[2]])),
      dir: spin(e.dir),
      up: spin(upright([0, 0, 1], e.dir)),
      laid: laid(e.spec),
    })),
  };
}

const INPUTS = [
  'pipework',
  'floors',
  'units',
  'routeNodes',
  'routes',
  'devices',
  'panels',
] as const;
let last: { project: Project; result: PipeAssembly[] } | undefined;
/** Jediný výpočet polohy dílů, spojů a spádů pro nákres, kontrolu, výkaz i MCP. */
export function pipeAssemblies(p: Project): PipeAssembly[] {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = computePipeAssemblies(p);
  last = { project: p, result };
  return result;
}

export const PIPE_FIT_MM = 1;
const near = (v: V3, w: V3) => len(add(v, w, -1)) < 1e-9;

/** Totéž bez paměti, pro rozpracovaný projekt uvnitř příkazu. */
export function computePipeAssemblies(p: Project): PipeAssembly[] {
  const work = p.pipework;
  if (!work) return [];
  const profiles = new Map(work.profiles.map((x) => [x.id, x]));
  const products = new Map(work.products.map((x) => [x.id, x]));
  const numbers = { sewage: 0, radon: 0 };
  const out = work.runs.map((run): PipeAssembly => {
    const mark = `${run.use === 'sewage' ? 'K' : 'R'}${++numbers[run.use]}`;
    return place(p, run, mark, profiles, products);
  });
  for (const a of out) check(p, a, out, work);
  return out;
}

function place(
  p: Project,
  run: PipeRun,
  mark: string,
  profiles: Map<Id, PipeProfile>,
  products: Map<Id, PipeProduct>,
): PipeAssembly {
  const issues: PipeIssue[] = [];
  const base = p.floors[run.floorId]?.elevationMm ?? 0;
  const start: V3 = [run.start.x, run.start.y, base + run.start.zMm];
  const children = new Map<string, PipePart[]>();
  for (const x of run.parts) {
    const key = x.on ? `${x.on.partId}/${x.on.end}` : '';
    children.set(key, [...(children.get(key) ?? []), x]);
  }
  const parts: PlacedPipe[] = [];
  const visit = (part: PipePart, on: PipeMate, parent: PlacedPipeEnd | null) => {
    const product = products.get(part.productId);
    if (!product) return;
    const report = (code: PipeIssueCode, at: V3, end: number | null, rest?: Partial<PipeIssue>) =>
      issues.push({ code, runId: run.id, partId: part.id, end, at, ...rest });
    const placed = placePipe(product, part, on, profiles);
    const ends = placed.ends.map((e, index): PlacedPipeEnd => {
      const profile = profiles.get(e.spec.profileId) ?? null;
      const boreMm = boreOf(profile);
      const flat = Math.hypot(e.dir[0], e.dir[1]);
      return {
        index,
        spec: e.spec,
        profile,
        at: e.at,
        dir: e.dir,
        up: e.up,
        odMm: profile?.odMm ?? null,
        boreMm,
        insertMm: null,
        invertMm: boreMm === null ? null : e.at[2] - (boreMm / 2) * flat,
        mate: null,
        start: false,
        mark: part.marks.find((m) => m.end === index) ?? null,
      };
    });
    const own = ends[part.own];
    if (own) {
      own.insertMm = placed.insertMm;
      own.mate = part.on;
      own.start = !part.on;
      own.mark = null;
      if (parent) {
        parent.insertMm = placed.insertMm;
        parent.mate = { partId: part.id, end: part.own };
      }
      if (!on.spec) report('startEnd', own.at, part.own);
      else if (on.spec.joint === own.spec.joint) report('joint', own.at, part.own);
      else if (on.spec.profileId !== own.spec.profileId) report('profile', own.at, part.own);
      else if (placed.insertMm === null) report('depth', own.at, part.own);
    }
    const { gaps } = pipeLocalEnds(product, part);
    if (gaps.length) report('dims', ends[0]!.at, null);
    if (!product.uses.includes(run.use)) report('use', ends[0]!.at, null);
    const { dims } = product;
    const stick = isPipeStick(product.family);
    const trimmed = stick && part.plainMm === null ? part.trimMm : 0;
    if (trimmed && !ends.some((e) => e.spec.cut)) report('trim', ends[0]!.at, null);
    else if (trimmed && dims.lengthMm !== null && trimmed >= dims.lengthMm)
      report('trim', ends[0]!.at, null, { value: trimmed, limit: dims.lengthMm });
    else if (part.trimMm && !stick) report('trim', ends[0]!.at, null);
    const depth = ends.find((e) => e.spec.joint === 'spigot');
    const lengthMm =
      part.plainMm ??
      (dims.lengthMm === null
        ? null
        : dims.lengthKind === 'total' || !depth
          ? dims.lengthMm - trimmed
          : null);
    parts.push({
      part,
      product,
      mark: `${mark}.${parts.length + 1}`,
      ends,
      downEnd: null,
      slopePct: null,
      fallMm: null,
      lengthMm,
      gainMm: 0,
    });
    // hlavní směr napřed, odbočky potom
    for (const e of ends) {
      if (e === own) continue;
      const spec = placed.ends[e.index]!;
      for (const child of children.get(`${part.id}/${e.index}`) ?? [])
        visit(child, { ...e, spec: e.spec, laid: spec.laid }, e);
    }
  };
  const { dir, up } = pipeStartFrame(run);
  for (const root of children.get('') ?? [])
    visit(
      root,
      {
        at: start,
        dir,
        up,
        spec: run.startEnd && { ...run.startEnd, depthMm: null },
        laid: false,
      },
      null,
    );
  for (const x of parts) {
    const own = x.ends[x.part.own]!;
    const exit = x.ends.find((e) => e.mate && e !== own) ?? x.ends.find((e) => e !== own);
    // přírůstek mezi čelem předchozího spoje a čelem dalšího spoje
    if (exit)
      x.gainMm =
        len(add(exit.at, own.at, -1)) -
        (own.spec.joint === 'spigot' ? (own.insertMm ?? 0) : 0) -
        (exit.spec.joint === 'spigot' ? (exit.insertMm ?? 0) : 0);
  }
  return {
    run,
    mark,
    parts,
    ends: parts.flatMap((x) =>
      x.ends.flatMap((e) => (e.mate || e.start ? [] : [{ partId: x.part.id, end: e.index }])),
    ),
    issues,
  };
}

/** Bod jednoho podlaží v souřadnicích druhého; podlaží můžou být různě posunutá a otočená. */
export function betweenFloors(p: Project, from: Id, to: Id, v: Point): Point {
  const [a, b] = [p.floors[from]?.placement, p.floors[to]?.placement];
  if (from === to || !a || !b) return { x: v.x, y: v.y };
  const w = applyPlacement(v, a);
  const c = Math.cos(rad(-b.rotationDeg));
  const s = Math.sin(rad(-b.rotationDeg));
  const [x, y] = [w.x - b.offsetMm.x, w.y - b.offsetMm.y];
  return { x: x * c - y * s, y: x * s + y * c };
}
/** Skutečné místo cíle v souřadnicích podlaží sestavy; výška null = nezadaná. */
export function pipeTargetPoint(
  p: Project,
  floorId: Id,
  target: PipeTarget,
  all: PipeAssembly[],
): { x: number; y: number; z: number | null; end: PlacedPipeEnd | null } | null {
  const level = (id: Id) => p.floors[id]?.elevationMm ?? 0;
  const here = (v: { floorId: Id; x: number; y: number }) =>
    betweenFloors(p, v.floorId, floorId, v);
  if (target.kind === 'place')
    return { ...here(target), z: level(target.floorId) + target.zMm, end: null };
  if (target.kind === 'node') {
    const n = effectiveRouteNodes(p)[target.id];
    return n ? { ...here(n), z: level(n.floorId) + n.zMm, end: null } : null;
  }
  if (target.kind === 'unit') {
    const u = p.units[target.id];
    if (!u) return null;
    const z = u.ports.find((x) => x.medium === 'sewage')?.zMm ?? null;
    return { ...here(u), z: z === null ? null : level(u.floorId) + z, end: null };
  }
  for (const a of all) {
    const end = a.parts.find((x) => x.part.id === target.partId)?.ends[target.end];
    if (!end) continue;
    const { x, y } = betweenFloors(p, a.run.floorId, floorId, { x: end.at[0], y: end.at[1] });
    return { x, y, z: end.at[2], end };
  }
  return null;
}

function check(p: Project, a: PipeAssembly, all: PipeAssembly[], work: Pipework) {
  const { run, parts, issues } = a;
  const byId = new Map(parts.map((x) => [x.part.id, x]));
  const push = (
    code: PipeIssueCode,
    x: PlacedPipe,
    e: PlacedPipeEnd | null,
    rest: Partial<PipeIssue> = {},
  ) =>
    issues.push({
      code,
      runId: run.id,
      partId: x.part.id,
      end: e?.index ?? null,
      at: (e ?? x.ends[0]!).at,
      ...rest,
    });

  // ---- odkud kam teče
  const root = parts.find((x) => !x.part.on);
  if (run.from === 'outlet') for (const x of parts) x.downEnd = x.part.own;
  else if (root) {
    const mouth = parts.flatMap((x) =>
      x.ends
        .filter((e) =>
          x.product.family === 'outlet' ? true : !e.mate && e.mark?.state === 'outlet',
        )
        .map((e) => ({ x, e })),
    )[0];
    if (mouth) {
      for (const x of parts) x.downEnd = x.part.own;
      let at: { x: PlacedPipe; end: number } | null = { x: mouth.x, end: mouth.e.index };
      while (at) {
        const here: PlacedPipe = at.x;
        here.downEnd = at.end;
        const { on }: PipePart = here.part;
        at = on ? { x: byId.get(on.partId)!, end: on.end } : null;
      }
    } else push('noOutlet', root, root.ends[root.part.own]!);
  }

  const limit = run.minSlopePct ?? p.serviceSettings?.minSlopePct ?? null;
  for (const x of parts) {
    const down = x.downEnd === null ? null : x.ends[x.downEnd]!;
    if (down && run.use === 'sewage') {
      for (const e of x.ends) {
        if (e === down) continue;
        const flat = Math.hypot(e.at[0] - down.at[0], e.at[1] - down.at[1]);
        const same = e.spec.profileId === down.spec.profileId;
        const [hi, lo] =
          same && (e.invertMm === null || down.invertMm === null)
            ? [e.at[2], down.at[2]]
            : [e.invertMm, down.invertMm];
        const fall = hi === null || lo === null ? null : hi - lo;
        // svislý díl procentní spád nemá, jen rozdíl výšky
        const slope = fall === null || flat <= 1 ? null : (fall / flat) * 100;
        if (e.index === x.ends.find((v) => v !== down)!.index) {
          x.fallMm = fall;
          // skok dna v přechodu ani koleno do svislice procentní spád nemají
          const steep = [e, down].some((v) => Math.abs(v.dir[2]) > Math.SQRT1_2);
          x.slopePct = steep || !same ? null : slope;
        }
        if (fall !== null && fall < -1e-6 && flat <= 1) push('backfall', x, e, { value: fall });
        if (slope !== null && slope <= 1e-6) push('backfall', x, e, { value: slope });
        else if (slope !== null && limit !== null && slope < limit - 1e-6)
          push('lowSlope', x, e, { value: slope, limit });
        if (e.boreMm !== null && down.boreMm !== null && down.boreMm < e.boreMm - 1e-6)
          push('narrower', x, e, { value: down.boreMm, limit: e.boreMm });
        // přítok z boku má mít složku ve směru odtoku
        if (x.ends.length > 2 && dot(e.dir, down.dir) > 1e-3) push('against', x, e);
      }
    }
    for (const e of x.ends) {
      if (e.mate || e.start) continue;
      if (!e.mark) {
        push('open', x, e);
        continue;
      }
      const { target, profileId } = e.mark;
      if (profileId && profileId !== e.spec.profileId) push('targetProfile', x, e);
      if (target) aim(x, e, target);
    }
  }
  if (root && run.startTarget) {
    const goal = pipeTargetPoint(p, run.floorId, run.startTarget, all);
    const own = root.ends[root.part.own]!;
    if (!goal) push('targetGone', root, own);
    else {
      const from: V3 = [
        run.start.x,
        run.start.y,
        (p.floors[run.floorId]?.elevationMm ?? 0) + run.start.zMm,
      ];
      const to: V3 = [goal.x, goal.y, goal.z ?? from[2]];
      const reach = run.startTarget.kind === 'unit' ? UNIT_REACH_MM : PIPE_FIT_MM;
      if (
        Math.hypot(to[0] - from[0], to[1] - from[1]) > reach ||
        Math.abs(to[2] - from[2]) > PIPE_FIT_MM
      )
        push('target', root, own, { gap: gapTo(from, pipeStartFrame(run).dir, to) });
    }
  }

  function aim(x: PlacedPipe, e: PlacedPipeEnd, target: PipeTarget) {
    const goal = pipeTargetPoint(p, run.floorId, target, all);
    if (!goal) return push('targetGone', x, e);
    let to: V3 = [goal.x, goal.y, goal.z ?? e.at[2]];
    if (goal.end) {
      const other = goal.end;
      if (other.spec.joint === e.spec.joint) push('joint', x, e);
      else if (other.spec.profileId !== e.spec.profileId) push('targetProfile', x, e);
      const socket = e.spec.joint === 'socket' ? e : other;
      const spigot = socket === e ? other : e;
      const insert = pipeInsertion(socket.profile, socket.spec, isLaid(work, all, spigot));
      if (insert === null) push('depth', x, e);
      to = add([goal.x, goal.y, other.at[2]], other.dir, -(insert ?? 0));
    }
    const gap = gapTo(e.at, e.dir, to);
    const flat = Math.hypot(to[0] - e.at[0], to[1] - e.at[1]);
    const reach = target.kind === 'unit' ? UNIT_REACH_MM : PIPE_FIT_MM;
    if (flat > reach || Math.abs(to[2] - e.at[2]) > PIPE_FIT_MM) push('target', x, e, { gap });
    else if (goal.end && dot(goal.end.dir, e.dir) > -Math.cos(rad(0.5)))
      push('target', x, e, { gap });
  }
}
/** Zařízení je v půdorysu značka, výtok má do této vzdálenosti od ní. */
const UNIT_REACH_MM = 300;
function isLaid(work: Pipework, all: PipeAssembly[], e: PlacedPipeEnd): boolean {
  const x = all.flatMap((a) => a.parts).find((v) => v.ends.includes(e));
  return (
    e.spec.joint === 'spigot' &&
    x?.part.plainMm === null &&
    work.products.find((v) => v.id === x.part.productId)?.dims.lengthKind === 'laid'
  );
}
/** Rozdíl do cíle ve směru konce, stranou a výškově. */
export function gapTo(at: V3, dir: V3, to: V3): NonNullable<PipeIssue['gap']> {
  const v = add(to, at, -1);
  const flat = Math.hypot(dir[0], dir[1]);
  if (flat < 1e-6)
    return { alongMm: v[2] * Math.sign(dir[2]), sideMm: Math.hypot(v[0], v[1]), upMm: 0 };
  const [cx, cy] = [dir[0] / flat, dir[1] / flat];
  const run = v[0] * cx + v[1] * cy;
  return {
    alongMm: run / flat,
    sideMm: v[1] * cx - v[0] * cy,
    // o kolik cíl leží nad prodlouženou osou
    upMm: v[2] - (run / flat) * dir[2],
  };
}

export type PipeTurn = 'left' | 'right' | 'up' | 'down';
/**
 * Natočení, při kterém výstup míří na danou stranu a má zadané stoupání v %. Bez spádu míří
 * čistě do strany. Null = díl osu nemění nebo spádu natočením dosáhnout nejde.
 */
export function pipeRoll(
  product: PipeProduct,
  own: number,
  exit: number,
  on: Pick<PipeMate, 'dir' | 'up'>,
  side: PipeTurn,
  risePct: number | null,
): number | null {
  const { ends } = pipeLocalEnds(product);
  if (!ends[own] || !ends[exit]) return null;
  const dirAt = (rollDeg: number) =>
    placePipe(
      product,
      { own, rollDeg, trimMm: 0, plainMm: null },
      { at: [0, 0, 0], dir: on.dir, up: on.up, spec: null, laid: false },
      new Map(),
    ).ends[exit]!.dir;
  // směr výstupu je a + b·cos + c·sin
  const [d0, d90, d180] = [dirAt(0), dirAt(90), dirAt(180)];
  const a = unscaled(add(d0, d180), 0.5);
  const b = add(d0, a, -1);
  const c = add(d90, a, -1);
  if (len(b) < 1e-6) return null;
  const angle = (x: number, y: number) => (Math.atan2(y, x) * 180) / Math.PI;
  const vertical = Math.hypot(on.dir[0], on.dir[1]) < 1e-6;
  if (vertical) {
    // ze svislice se vybírá strana podle osy začátku: nahoru = po jejím směru, dolů = proti
    const l = leftOf(on.up);
    const want = {
      ...{ up: on.up, left: l },
      ...{ down: unscaled(on.up, -1), right: unscaled(l, -1) },
    }[side];
    return norm(angle(dot(b, want), dot(c, want)));
  }
  const left = unit(leftOf(on.dir));
  if (side === 'up' || side === 'down') {
    const s = side === 'up' ? 1 : -1;
    return norm(angle(b[2] * s, c[2] * s));
  }
  const sign = side === 'left' ? 1 : -1;
  const want = risePct === null ? null : Math.sin(Math.atan(risePct / 100));
  if (want === null) return norm(angle(dot(b, left) * sign, dot(c, left) * sign));
  const amp = Math.hypot(b[2], c[2]);
  const k = (want - a[2]) / amp;
  if (amp < 1e-9 || Math.abs(k) > 1) return null;
  const mid = angle(b[2], c[2]);
  const off = (Math.acos(k) * 180) / Math.PI;
  const best = [mid + off, mid - off].sort(
    (x, y) => dot(dirAt(y), left) * sign - dot(dirAt(x), left) * sign,
  )[0]!;
  return norm(best);
}
/** Vlevo při pohledu po směru; osa y ve výkresu míří dolů, proto opačně než v matematice. */
const leftOf = (v: V3): V3 => cross(v, [0, 0, 1]);
const unscaled = (v: V3, k: number): V3 => [v[0] * k, v[1] * k, v[2] * k];
const norm = (deg: number) => {
  const v = ((deg % 360) + 360) % 360;
  return Math.round((v > 180 ? v - 360 : v) * 1e6) / 1e6;
};

/** Posunul se některý zamčený díl? Kontroluje se po každé změně sestavy. */
export function movedLockedPipe(before: PipeAssembly[], after: PipeAssembly[]): PlacedPipe | null {
  const next = new Map(after.flatMap((a) => a.parts).map((x) => [x.part.id, x]));
  for (const a of before)
    for (const x of a.parts) {
      if (!x.part.locked && !a.run.locked) continue;
      const y = next.get(x.part.id);
      if (!y || x.ends.some((e, i) => !y.ends[i] || !close(e.at, y.ends[i]!.at))) return x;
    }
  return null;
}
const close = (a: V3, b: V3) => near(a, b) || len(add(a, b, -1)) < 0.01;
