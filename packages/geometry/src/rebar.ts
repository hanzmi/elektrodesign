import {
  type BarGroup,
  type BarShape,
  type BarType,
  type FormBlockType,
  type Id,
  type Point,
  type Project,
} from '@ed/core';
import { type LaidBlock, blockLayout } from './block-laying';
import { type CutPlan, cutStock } from './cut-stock';
import { featureRange } from './foundation-slab';
import { pointInPolygon } from './polygon';
import { projectOnSegment } from './segment';
import { foundationTakeoff } from './foundation';
import { type Vec2, add, cross, distance, dot, lerp, normalize, sub } from './vec2';

/** Prostý součet ramen, nebo střednice s oblouky podle toho, k čemu jsou kóty. null = chybí údaj. */
export function barLength(s: BarShape, diameterMm: number): number | null {
  if (s.developedMm !== null) return s.developedMm;
  if (!s.legsMm.length) return null;
  const legs = s.legsMm.reduce((a, b) => a + b, 0) + s.hooksMm;
  if (s.ref === 'sum' || !s.bends) return legs;
  if (s.radiusMm === null) return null;
  const axis = s.radiusMm + diameterMm / 2;
  const corner = s.ref === 'outer' ? s.radiusMm + diameterMm : axis;
  const mm = legs - s.bends * (2 * corner - (Math.PI / 2) * axis);
  return mm > 0 ? mm : null;
}

/** Rozteče od první do poslední osy včetně obou konců; nikdy víc než zadaná rozteč. */
export function spacingPositions(from: number, to: number, spacingMm: number): number[] {
  if (to < from - 1e-6) return [];
  if (to - from < 1e-6) return [from];
  const n = Math.max(1, Math.ceil((to - from) / spacingMm - 1e-6));
  return Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
}
/** Zóny s vlastní roztečí; poloha na společné hranici je jen jednou. */
export function zonePositions(
  zones: readonly { fromMm: number; toMm: number; spacingMm: number }[],
): number[] {
  const all = zones
    .flatMap((z) => spacingPositions(z.fromMm, z.toMm, z.spacingMm))
    .sort((a, b) => a - b);
  return all.filter((x, i) => !i || x - all[i - 1]! > 0.5);
}

export interface SplitRule {
  stockMm: number;
  lapMm: number;
  minPieceMm: number | null;
  zones: readonly { fromMm: number; toMm: number }[] | null;
}
export interface SplitBar {
  /** Díly od začátku běhu; sousední se překrývají o přesah. */
  pieces: { from: number; to: number }[];
  issues: ('lapPlace' | 'minPiece')[];
}
/** Souvislý prut z prodávaných délek. `cap` je nejzazší konec prvního dílu. */
export function splitBar(lengthMm: number, r: SplitRule, cap = Infinity): SplitBar {
  const pieces: SplitBar['pieces'] = [];
  const issues = new Set<SplitBar['issues'][number]>();
  /** Nejzazší konec dílu do `max`, jehož přesah leží celý v povolené zóně. */
  const endBefore = (max: number, min: number): number | null => {
    if (!r.zones) return max >= min ? max : null;
    const ends = r.zones.flatMap((z) => {
      const e = Math.min(max, z.toMm);
      return e >= min && e - r.lapMm >= z.fromMm - 1e-6 ? [e] : [];
    });
    return ends.length ? Math.max(...ends) : null;
  };
  let from = 0;
  while (lengthMm - from > r.stockMm + 1e-6 || (!pieces.length && cap < lengthMm - 1e-6)) {
    const max = Math.min(from + r.stockMm, pieces.length ? Infinity : cap, lengthMm);
    let to = endBefore(max, from + r.lapMm + 1);
    if (to === null) {
      issues.add('lapPlace');
      to = max;
    }
    // poslední díl nesmí vyjít kratší, než je dovoleno
    if (r.minPieceMm && lengthMm - (to - r.lapMm) < r.minPieceMm) {
      const back = endBefore(lengthMm - r.minPieceMm + r.lapMm, from + r.minPieceMm);
      if (back === null) issues.add('minPiece');
      else to = Math.min(to, back);
    }
    pieces.push({ from, to });
    if (to - r.lapMm <= from + 1e-6) break;
    from = to - r.lapMm;
  }
  pieces.push({ from, to: lengthMm });
  if (r.minPieceMm && pieces.length > 1 && pieces.some((x) => x.to - x.from < r.minPieceMm! - 1e-6))
    issues.add('minPiece');
  return { pieces, issues: [...issues] };
}

export interface RebarIssue {
  /**
   * lost = konstrukce už není; anchorage = chybí ukončení konce; shape = rozvin nejde určit;
   * lapMissing = běh je delší než tyč a přesah není zadaný; lapPlace = styk nevychází do povoleného
   * místa; minPiece = díl by byl kratší než dovolený; stagger = styky sousedních prutů jsou u sebe;
   * tooLong = kus je delší než prodávaná tyč; noLength = není zadaná prodávaná délka; outside =
   * poloha leží mimo běh; cavity = poloha neprochází dutinou ve všech řadách; cavityData = dutiny
   * tvárnic nejsou zadané; opening = prut prochází otvorem; noCorner = vybrané konstrukce nemají styk; positions = polohy nebo
   * počty nejsou zadané.
   */
  code:
    | 'lost'
    | 'anchorage'
    | 'shape'
    | 'lapMissing'
    | 'lapPlace'
    | 'minPiece'
    | 'stagger'
    | 'tooLong'
    | 'noLength'
    | 'outside'
    | 'cavity'
    | 'cavityData'
    | 'opening'
    | 'noCorner'
    | 'positions';
  groupId: Id;
  n?: number;
}
interface VerticalZone {
  wallId: Id | null;
  wallTopMm: number | null;
  slab: 'unknown' | 'outside' | 'opening' | 'concrete';
  bottomMm: number | null;
  topMm: number | null;
  positions: number;
  first: Point & { floorId: Id };
}

/** Rozvin ohýbaného prutu sám o sobě neurčuje výšku. */
export function canCheckVertical(group: BarGroup) {
  const s = group.shape;
  return group.placing.kind === 'across' && s?.kind === 'straight' && !s.bends && !s.hooksMm;
}

function verticalReach(p: Project, t: ReturnType<typeof foundationTakeoff>, item: RebarItem) {
  const { group, type, points } = item;
  const startMm = group.verticalStartMm;
  if (startMm == null || !canCheckVertical(group)) return null;
  const length = barLength(group.shape!, type.diameterMm);
  const endMm = length === null ? null : startMm + length;
  const zones = new Map<string, VerticalZone>();
  const walls = t.blockWalls.filter((w) =>
    group.targets.some((x) => x.kind === 'blocks' && (!x.wallId || x.wallId === w.wall.id)),
  );
  const features = p.foundation!.features.map((x) => ({
    x,
    polygon: t.features.find((v) => v.id === x.id)?.polygon,
  }));
  for (const point of points) {
    let slab: VerticalZone['slab'] = 'unknown';
    let bottomMm: number | null = null,
      topMm: number | null = null;
    if (t.slab && point.floorId === t.floorId && t.polygons.length) {
      if (!t.polygons.some((poly) => pointInPolygon(point, poly))) slab = 'outside';
      else {
        slab = 'concrete';
        bottomMm = t.slab.z0;
        topMm = t.slab.z1;
        let pocket = Infinity;
        for (const { x, polygon } of features) {
          if (!polygon || !pointInPolygon(point, polygon)) continue;
          if (x.kind === 'opening') {
            slab = 'opening';
            break;
          }
          const { z0, z1 } = featureRange(x, t.slab);
          if (x.kind === 'pocket') pocket = Math.min(pocket, z0);
          if (x.kind === 'thickening') bottomMm = Math.min(bottomMm, z0);
          if (x.kind === 'raise') topMm = Math.max(topMm, z1);
        }
        // Kapsa a náběh shora mohou dát dvě oddělená pásma betonu.
        if (pocket < Infinity && topMm > t.slab.z1) slab = 'unknown';
        topMm = Math.min(topMm, pocket);
        if (slab === 'concrete' && topMm <= bottomMm) slab = 'opening';
        if (slab !== 'concrete') bottomMm = topMm = null;
      }
    }
    const matches = walls.filter(
      (w) => w.floorId === point.floorId && projectOnSegment(point, w.a, w.b).distance < 0.5,
    );
    for (const wall of matches.length ? matches : [null]) {
      const wallId = wall?.wall.id ?? null;
      const key = [point.floorId, wallId, slab, bottomMm, topMm].join('/');
      const old = zones.get(key);
      if (old) old.positions++;
      else
        zones.set(key, {
          wallId,
          wallTopMm: wall?.topMm ?? null,
          slab,
          bottomMm,
          topMm,
          positions: 1,
          first: point,
        });
    }
  }
  return {
    startMm,
    endMm,
    zones: [...zones.values()].map((z) => {
      const wallDeltaMm = endMm === null || z.wallTopMm === null ? null : endMm - z.wallTopMm;
      if (endMm === null || z.bottomMm === null || z.topMm === null)
        return { ...z, wallDeltaMm, gapMm: null, insideMm: null, aboveMm: null };
      return {
        ...z,
        wallDeltaMm,
        gapMm: Math.max(0, z.bottomMm - endMm),
        insideMm: Math.max(0, Math.min(endMm, z.topMm) - Math.max(startMm, z.bottomMm)),
        aboveMm: Math.max(0, endMm - z.topMm),
      };
    }),
  };
}

export interface RebarItem {
  vertical: ReturnType<typeof verticalReach>;
  group: BarGroup;
  type: BarType;
  /** Počet poloh, rohů nebo průběžných prutů. */
  positions: number;
  /** Délky dílů k nařezání. */
  pieces: { mm: number; count: number }[];
  laps: number;
  metres: number;
  /** null = hmotnost na metr není zadaná. */
  kg: number | null;
  floorId: Id | null;
  /** Kreslení v souřadnicích podlaží. */
  points: (Point & { floorId: Id })[];
  lines: { floorId: Id; a: Point; b: Point }[];
  /** Polohy podél běhu a polohy dutin společných všem řadám; jen je-li běh jediný. */
  at: number[] | null;
  allowed: number[] | null;
  /** Polohy po přesunu ze stojin do nejbližších volných dutin; null = není co přesouvat. */
  moved: number[] | null;
}
export interface RebarCut {
  type: BarType;
  stage: number | null;
  /** Vybraná prodávaná délka. */
  stockMm: number;
  plan: CutPlan<string>;
  /** Hmotnost nakoupených tyčí. */
  kg: number | null;
  /** Kusy delší než každá prodávaná tyč; v nářezu nejsou. */
  tooLong: number;
}
export interface VerticalBar extends Point {
  floorId: Id;
  groupId: Id;
  mark: string;
  z0: number;
  z1: number;
  diameterMm: number;
  conflict: boolean;
}

interface BarConflict {
  a: Id;
  b: Id;
  count: number;
  first: {
    floorId: Id;
    x: number;
    y: number;
    z0: number;
    z1: number;
    axisDistanceMm: number;
    requiredMm: number;
  };
}

/** Pouze jednotlivé přímé svislé pruty. Počet na pozici neurčuje odsazení svazku. */
function verticalModel(items: RebarItem[]) {
  const bars: VerticalBar[] = [];
  const omitted: Id[] = [];
  const conflicts = new Map<string, BarConflict>();
  // Průměr podle schématu nepřekročí 100 mm. Sousední buňky postačí i na hranici.
  const grid = new Map<string, VerticalBar[]>();
  for (const { group, type, points, vertical } of items) {
    if (
      !vertical ||
      vertical.endMm === null ||
      !points.length ||
      group.placing.kind !== 'across' ||
      group.placing.perPosition !== 1
    ) {
      omitted.push(group.id);
      continue;
    }
    for (const point of points) {
      const bar: VerticalBar = {
        ...point,
        groupId: group.id,
        mark: group.mark,
        z0: vertical.startMm,
        z1: vertical.endMm,
        diameterMm: type.diameterMm,
        conflict: false,
      };
      const cellX = Math.floor(bar.x / 100),
        cellY = Math.floor(bar.y / 100);
      const key = (x: number, y: number) => [bar.floorId, x, y].join('/');
      for (let x = cellX - 1; x <= cellX + 1; x++)
        for (let y = cellY - 1; y <= cellY + 1; y++) {
          for (const other of grid.get(key(x, y)) ?? []) {
            const z0 = Math.max(bar.z0, other.z0),
              z1 = Math.min(bar.z1, other.z1);
            if (z1 <= z0) continue;
            const axisDistanceMm = distance(bar, other),
              requiredMm = (bar.diameterMm + other.diameterMm) / 2;
            if (axisDistanceMm >= requiredMm - 1e-6) continue;
            bar.conflict = other.conflict = true;
            const pair = other.groupId + '/' + bar.groupId;
            const old = conflicts.get(pair);
            if (old) old.count++;
            else
              conflicts.set(pair, {
                a: other.groupId,
                b: bar.groupId,
                count: 1,
                first: {
                  floorId: bar.floorId,
                  x: other.x,
                  y: other.y,
                  z0,
                  z1,
                  axisDistanceMm,
                  requiredMm,
                },
              });
          }
        }
      const k = key(cellX, cellY);
      const cell = grid.get(k);
      if (cell) cell.push(bar);
      else grid.set(k, [bar]);
      bars.push(bar);
    }
  }
  return { bars, omitted, conflicts: [...conflicts.values()] };
}

export interface RebarResult {
  verticalModel: ReturnType<typeof verticalModel>;
  items: RebarItem[];
  issues: RebarIssue[];
  cuts: RebarCut[];
  /** Pasy a úseky bednění s pruty; jejich odhad kg/m se nepočítá. */
  strips: Set<Id>;
  walls: Set<Id>;
}

interface Segment {
  floorId: Id;
  a: Vec2;
  b: Vec2;
  widthMm: number;
  /** Jen úseky se stejnou úrovní na sebe navazují. */
  z: number;
  wallId: Id | null;
}
interface Chain extends Segment {
  lengthMm: number;
  parts: Segment[];
}
/** Navazující úseky v jedné přímce jsou pro výztuž jeden běh. */
function chainsOf(list: readonly Segment[]): Chain[] {
  const open = list.map((s): Chain => ({ ...s, lengthMm: distance(s.a, s.b), parts: [s] }));
  for (let i = 0; i < open.length; i++)
    for (let j = i + 1; j < open.length; j++) {
      const [x, y] = [open[i]!, open[j]!];
      if (x.floorId !== y.floorId || Math.abs(x.z - y.z) > 0.5) continue;
      const u = normalize(sub(x.b, x.a));
      const v = normalize(sub(y.b, y.a));
      if (Math.abs(cross(u, v)) > 1e-3) continue;
      const [ya, yb] = dot(u, v) > 0 ? [y.a, y.b] : [y.b, y.a];
      const after = distance(x.b, ya) <= 1;
      if (!after && distance(yb, x.a) > 1) continue;
      open[i] = {
        ...x,
        a: after ? x.a : ya,
        b: after ? yb : x.b,
        lengthMm: x.lengthMm + y.lengthMm,
        parts: [...x.parts, ...y.parts],
      };
      open.splice(j, 1);
      // delší běh může navázat i na dřív přeskočený úsek
      j = i;
    }
  return open;
}

const INPUTS = ['foundation', 'floors', 'floorOrder', 'walls', 'wallNodes', 'rooms'] as const;
let last: { project: Project; result: RebarResult } | undefined;
/** Výztuž pasů a ztraceného bednění po prutech. */
export function foundationRebar(p: Project): RebarResult {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = compute(p);
  last = { project: p, result };
  return result;
}

function compute(p: Project): RebarResult {
  const f = p.foundation;
  const none = {
    verticalModel: verticalModel([]),
    items: [],
    issues: [],
    cuts: [],
    strips: new Set<Id>(),
    walls: new Set<Id>(),
  };
  if (!f?.bars.length) return none;
  const t = foundationTakeoff(p);
  const issues: RebarIssue[] = [];
  const items: RebarItem[] = [];
  const strips = new Set<Id>();
  const walls = new Set<Id>();

  const segmentsOf = (g: BarGroup): Segment[] =>
    g.targets.flatMap((x): Segment[] => {
      if (x.kind === 'strip') {
        const runs = t.strips
          .filter((s) => s.strip.id === x.stripId)
          .flatMap((s) => s.runs)
          .filter((r) => !x.runId || r.id === x.runId);
        if (runs.length) strips.add(x.stripId);
        return runs.map((r) => ({
          floorId: r.floorId,
          ...r.ends,
          widthMm: r.widthMm + 2 * Math.abs(r.offsetMm),
          z: r.bottomMm,
          wallId: null,
        }));
      }
      return t.blockWalls
        .filter((w) => !x.wallId || w.wall.id === x.wallId)
        .map((w) => {
          walls.add(w.wall.id);
          return {
            floorId: w.floorId,
            a: w.a,
            b: w.b,
            widthMm: w.type.widthMm + 2 * Math.abs(w.axis.shiftMm ?? 0),
            z: w.baseMm,
            wallId: w.wall.id,
          };
        });
    });

  for (const group of f.bars) {
    const type = f.barTypes.find((x) => x.id === group.typeId);
    if (!type) continue;
    const say = (code: RebarIssue['code'], n?: number) => {
      const old = issues.find((x) => x.code === code && x.groupId === group.id);
      if (!old) issues.push({ code, groupId: group.id, ...(n && { n }) });
      else if (n) old.n = (old.n ?? 0) + n;
    };
    const all = segmentsOf(group);
    // týž úsek vybraný dvakrát (celý pas i jeho část) je v konstrukci jednou
    const segments = all.filter(
      (s, i) =>
        all.findIndex(
          (o) => o.z === s.z && distance(o.a, s.a) < 0.5 && distance(o.b, s.b) < 0.5,
        ) === i,
    );
    const lost = group.targets.some((x) =>
      x.kind === 'strip'
        ? !t.strips.some(
            (s) => s.strip.id === x.stripId && (!x.runId || s.runs.some((r) => r.id === x.runId)),
          )
        : !!x.wallId && !t.blockWalls.some((w) => w.wall.id === x.wallId),
    );
    if (lost || !segments.length) say('lost');
    const item: RebarItem = {
      vertical: null,
      group,
      type,
      positions: 0,
      pieces: [],
      laps: 0,
      metres: 0,
      kg: null,
      floorId: segments[0]?.floorId ?? null,
      points: [],
      lines: [],
      at: null,
      allowed: null,
      moved: null,
    };
    const cut = (mm: number, count: number) => {
      const same = item.pieces.find((x) => Math.abs(x.mm - mm) < 0.5);
      if (same) same.count += count;
      else item.pieces.push({ mm, count });
      item.metres += (mm * count) / 1000;
    };
    const stockMm = Math.max(0, ...type.lengthsMm);
    const { placing } = group;
    /** Kusy s pevným rozvinem. */
    const bent = (count: number) => {
      const mm = group.shape && barLength(group.shape, type.diameterMm);
      if (!mm) return say('shape');
      if (stockMm && mm > stockMm + 1e-6) say('tooLong');
      if (count) cut(mm, count);
    };
    if (placing.kind === 'along') {
      if (placing.startAddMm === null || placing.endAddMm === null) say('anchorage');
      const [s0, s1] = [placing.startAddMm ?? 0, placing.endAddMm ?? 0];
      const rowsOf = (wallId: Id) => f.blockWalls.find((w) => w.id === wallId)!.rows;
      const sets: { chains: Chain[]; count: number }[] = [
        ...placing.levels.map((l) => ({
          chains: chainsOf(segments.filter((s) => !s.wallId)),
          count: l.count,
        })),
        ...placing.rows.map((r) => ({
          chains: chainsOf(segments.filter((s) => s.wallId && rowsOf(s.wallId) >= r.row)),
          count: r.count,
        })),
      ];
      if (!sets.some((x) => x.chains.length) && segments.length) say('positions');
      for (const { chains, count } of sets)
        for (const c of chains) {
          const total = c.lengthMm + s0 + s1;
          if (total <= 0) {
            say('outside');
            continue;
          }
          item.positions += count;
          item.lines.push({ floorId: c.floorId, a: c.a, b: c.b });
          if (!stockMm || total <= stockMm + 1e-6) {
            cut(total, count);
            continue;
          }
          if (type.lapMm === null || type.lapMm >= stockMm) {
            // bez schváleného přesahu se prut nenastaví, délka zůstane jako jeden kus
            say('lapMissing');
            cut(total, count);
            continue;
          }
          const zones = placing.lapZones?.map((z) => ({
            fromMm: z.fromMm + s0,
            toMm: z.toMm + s0,
          }));
          const rule = {
            ...{ stockMm, lapMm: type.lapMm, minPieceMm: type.minPieceMm },
            zones: zones ?? null,
          };
          const first = splitBar(total, rule);
          const cap = (first.pieces[0]?.to ?? 0) - (placing.staggerMm ?? 0);
          const second =
            placing.staggerMm && count > 1 && cap > type.lapMm ? splitBar(total, rule, cap) : first;
          const joints = (b: SplitBar) => b.pieces.slice(1).map((x) => x.from + type.lapMm! / 2);
          if (placing.staggerMm && count > 1) {
            const close = joints(first).some((x) =>
              joints(second).some((y) => Math.abs(x - y) < placing.staggerMm! - 0.5),
            );
            if (close) say('stagger');
          }
          for (let i = 0; i < count; i++) {
            const bar = i % 2 ? second : first;
            for (const code of bar.issues) say(code);
            for (const x of bar.pieces) cut(x.to - x.from, 1);
            item.laps += bar.pieces.length - 1;
          }
        }
    } else if (placing.kind === 'across') {
      const { rule } = placing;
      const chains = chainsOf(segments);
      for (const c of chains) {
        const cavities = c.wallId ? cavitiesOf(p, c) : null;
        if (cavities === 'unknown') {
          if (rule.kind === 'cavities') {
            say('cavityData');
            continue;
          }
        }
        const known = cavities && cavities !== 'unknown' ? cavities : null;
        if (chains.length === 1) item.allowed = known?.through ?? null;
        const at =
          rule.kind === 'spacing'
            ? rule.firstMm === null || rule.lastMm === null || rule.spacingMm === null
              ? []
              : spacingPositions(rule.firstMm, c.lengthMm - rule.lastMm, rule.spacingMm)
            : rule.kind === 'zones'
              ? zonePositions(rule.zones)
              : rule.kind === 'manual'
                ? [...new Set(rule.atMm)].sort((a, b) => a - b)
                : (known?.bottom ?? []).filter((_, i) => i % rule.every === 0);
        const inside = at.filter((x) => x <= c.lengthMm + 0.5);
        if (inside.length < at.length) say('outside', at.length - inside.length);
        if (rule.kind === 'cavities' && !known) say('cavityData');
        if (known) {
          const bad = inside.filter((x) => !known.fits(x)).length;
          if (bad) say('cavity', bad);
        }
        const holes = inside.filter((x) => known?.opening(x) ?? openingAt(p, c, x)).length;
        if (holes) say('opening', holes);
        if (chains.length === 1) {
          item.at = inside;
          item.moved = known && nearest(inside, known.through, known.fits);
        }
        for (const x of inside) {
          const v = lerp(c.a, c.b, x / c.lengthMm);
          // prut ve společném rohu dvou běhů je v konstrukci jen jednou
          if (
            !item.points.some(
              (o) => o.floorId === c.floorId && distance(o, v) < Math.max(1, type.diameterMm),
            )
          )
            item.points.push({ floorId: c.floorId, ...v });
        }
      }
      item.positions = item.points.length;
      const why = issues.some(
        (x) => x.groupId === group.id && ['cavityData', 'outside'].includes(x.code),
      );
      if (!item.positions && segments.length && !why) say('positions');
      bent(item.positions * placing.perPosition);
    } else if (placing.kind === 'corner') {
      item.points = cornersOf(segments);
      item.positions = item.points.length;
      if (!item.positions && segments.length) say('noCorner');
      bent(item.positions * placing.perCorner);
    } else {
      item.positions = placing.count;
      bent(placing.count);
    }
    if (!stockMm) say('noLength');
    item.kg = type.kgPerM === null ? null : item.metres * type.kgPerM;
    item.pieces.sort((a, b) => b.mm - a.mm);
    item.vertical = verticalReach(p, t, item);
    items.push(item);
  }
  return {
    verticalModel: verticalModel(items),
    items,
    issues,
    cuts: cutPlans(items),
    strips,
    walls,
  };
}

/** Polohy, které v dutině jsou, zůstanou; ostatní dostanou nejbližší volnou společnou dutinu. */
function nearest(
  at: readonly number[],
  allowed: readonly number[],
  fits: (x: number) => boolean,
): number[] | null {
  if (!allowed.length || at.every(fits)) return null;
  const by = (v: number, list: readonly number[]) =>
    list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  const kept = at.filter(fits);
  const used = new Set(kept.map((v) => by(v, allowed)));
  for (const v of at) {
    const free = allowed.filter((x) => !used.has(x));
    if (fits(v) || !free.length) continue;
    const to = by(v, free);
    used.add(to);
    kept.push(to);
  }
  return kept.sort((a, b) => a - b);
}

/** Kde se vybrané konstrukce potkávají; společný roh více konstrukcí je jeden. */
function cornersOf(segments: readonly Segment[]): RebarItem['points'] {
  const out: { floorId: Id; at: Vec2; tol: number }[] = [];
  segments.forEach((x, i) =>
    segments.slice(i + 1).forEach((y) => {
      if (x.floorId !== y.floorId) return;
      const [u, v] = [normalize(sub(x.b, x.a)), normalize(sub(y.b, y.a))];
      const turn = cross(u, v);
      if (Math.abs(turn) < 0.05) return;
      const d = sub(y.a, x.a);
      const [s, q] = [cross(d, v) / turn, cross(d, u) / turn];
      const tol = Math.max(x.widthMm, y.widthMm) / 2 + 1;
      if (s < -tol || s > distance(x.a, x.b) + tol || q < -tol || q > distance(y.a, y.b) + tol)
        return;
      const at = add(x.a, { x: u.x * s, y: u.y * s });
      if (!out.some((o) => o.floorId === x.floorId && distance(o.at, at) <= Math.max(o.tol, tol)))
        out.push({ floorId: x.floorId, at, tol });
    }),
  );
  return out.map(({ floorId, at }) => ({ floorId, ...at }));
}

/** Je v místě otvor aspoň jedné řady? */
function openingAt(p: Project, c: Chain, x: number): boolean {
  const at = lerp(c.a, c.b, x / c.lengthMm);
  return c.parts.some((s) => {
    const wall = s.wallId && p.foundation!.blockWalls.find((w) => w.id === s.wallId);
    if (!wall) return false;
    const u = normalize(sub(s.b, s.a));
    const own = dot(sub(at, s.a), u);
    return wall.openings.some((o) => own > o.fromMm && own < o.toMm);
  });
}

/** Dutiny podél běhu; „unknown“ = některý kus je nemá zadané. */
function cavitiesOf(p: Project, c: Chain) {
  const layout = blockLayout(p);
  const ids = new Set(c.parts.map((x) => x.wallId));
  const own = layout.pieces.filter((x) => ids.has(x.wallId));
  const u = normalize(sub(c.b, c.a));
  const types = new Map(p.foundation!.blockTypes.map((x) => [x.id, x]));
  const rows = new Map<number, { from: number; to: number }[]>();
  for (const x of own) {
    const holes = pieceCavities(types.get(x.typeId)!, x);
    if (!holes) return 'unknown' as const;
    // polygon začíná levým čelem kusu
    const mid = {
      x: (x.polygon[0]!.x + x.polygon[3]!.x) / 2,
      y: (x.polygon[0]!.y + x.polygon[3]!.y) / 2,
    };
    const far = {
      x: (x.polygon[1]!.x + x.polygon[2]!.x) / 2,
      y: (x.polygon[1]!.y + x.polygon[2]!.y) / 2,
    };
    const [a, b] = [dot(sub(mid, c.a), u), dot(sub(far, c.a), u)];
    const dir = b >= a ? 1 : -1;
    const z = Math.round(x.z0);
    rows.set(z, [
      ...(rows.get(z) ?? []),
      ...holes.map((h) => {
        const [p0, p1] = [a + dir * h.from, a + dir * h.to];
        return { from: Math.min(p0, p1), to: Math.max(p0, p1) };
      }),
    ]);
  }
  const levels = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  const fits = (x: number) =>
    levels.length > 0 && levels.every((r) => r.some((h) => x > h.from + 1 && x < h.to - 1));
  const centre = (h: { from: number; to: number }) => (h.from + h.to) / 2;
  const inRun = (x: number) => x >= 0 && x <= c.lengthMm;
  const bottom = (levels[0] ?? [])
    .map(centre)
    .filter(inRun)
    .sort((a, b) => a - b);
  // místo společné všem řadám: průnik dutin
  const through = (levels[0] ?? [])
    .flatMap((h) =>
      levels.slice(1).reduce<{ from: number; to: number }[]>(
        (list, r) =>
          list.flatMap((x) =>
            r.flatMap((y) => {
              const both = { from: Math.max(x.from, y.from), to: Math.min(x.to, y.to) };
              return both.to - both.from > 2 ? [both] : [];
            }),
          ),
        [h],
      ),
    )
    .map(centre)
    .filter(inRun)
    .sort((a, b) => a - b);
  return { bottom, through, fits, opening: (x: number) => openingAt(p, c, x) };
}
/** Dutiny, které v kusu zůstaly, od jeho levého čela. */
function pieceCavities(t: FormBlockType, x: LaidBlock) {
  const piece = t.pieces.find((v) => v.kind === x.kind && v.code === x.code);
  if (!piece?.cavities) return null;
  const from = x.end === 'right' ? piece.lengthMm - x.lengthMm : 0;
  return piece.cavities.flatMap((c) => {
    const at = x.turned ? piece.lengthMm - c.atMm - c.lengthMm : c.atMm;
    const [a, b] = [Math.max(0, at - from), Math.min(x.lengthMm, at + c.lengthMm - from)];
    return b - a > 1 ? [{ from: a, to: b }] : [];
  });
}

/** Nářez podle oceli a etapy. Sklad se spotřebuje jednou, nejdřív v první etapě. */
function cutPlans(items: readonly RebarItem[]): RebarCut[] {
  const out: RebarCut[] = [];
  for (const type of new Set(items.map((x) => x.type))) {
    if (!type.lengthsMm.length) continue;
    const { kerfMm } = type;
    let offcuts = type.stock.flatMap((s) => Array.from({ length: s.count }, () => s.lengthMm));
    const own = items.filter((x) => x.type === type);
    const stages = [...new Set(own.map((x) => x.group.stage))].sort((a, b) => (a ?? 0) - (b ?? 0));
    for (const stage of stages) {
      const max = Math.max(...type.lengthsMm) + 1e-6;
      const all = own
        .filter((x) => x.group.stage === stage)
        .flatMap((x) => x.pieces.map((v) => ({ ...v, id: x.group.mark })));
      const pieces = all
        .filter((x) => x.mm <= max)
        .flatMap(({ id, mm, count }) =>
          Array.from({ length: count }, () => ({ id, mm: mm + kerfMm })),
        );
      const options = type.lengthsMm
        .filter((mm) => pieces.every((x) => x.mm <= mm + kerfMm + 1e-6))
        .map((stockMm) => ({
          stockMm,
          plan: cutStock(
            pieces,
            stockMm + kerfMm,
            offcuts.map((v) => v + kerfMm),
          ),
        }))
        .sort((a, b) => a.plan.units * a.stockMm - b.plan.units * b.stockMm);
      const [best] = options;
      if (!best || !pieces.length) continue;
      const plain = {
        ...best.plan,
        bins: best.plan.bins.map((b) => ({
          ...b,
          mm: b.mm - kerfMm,
          // poslední řez na konci tyče není potřeba, když nic nezbylo
          leftMm: Math.max(0, b.leftMm - kerfMm),
          pieces: b.pieces.map((x) => ({ ...x, mm: x.mm - kerfMm })),
        })),
      };
      for (const b of plain.bins)
        if (b.stock === 'offcut') {
          const i = offcuts.findIndex((v) => Math.abs(v - b.mm) < 1e-6);
          offcuts = offcuts.filter((_, k) => k !== i);
        }
      const bought = (best.plan.units * best.stockMm) / 1000;
      out.push({
        type,
        stage,
        stockMm: best.stockMm,
        plan: plain,
        tooLong: all.reduce((n, x) => n + (x.mm > max ? x.count : 0), 0),
        kg: type.kgPerM === null ? null : bought * type.kgPerM,
      });
    }
  }
  return out;
}

/** Orientační výztuž bednění bez položek po prutech, kg. */
export function blockRebarKg(p: Project): Map<Id, number> {
  const { walls } = foundationRebar(p);
  const out = new Map<Id, number>();
  for (const s of foundationTakeoff(p).blockWalls)
    if (s.wall.rebarKgPerM !== null && !walls.has(s.wall.id))
      out.set(
        s.wall.id,
        (out.get(s.wall.id) ?? 0) + (distance(s.a, s.b) / 1000) * s.wall.rebarKgPerM,
      );
  return out;
}
