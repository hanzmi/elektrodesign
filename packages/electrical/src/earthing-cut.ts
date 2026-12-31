import {
  type EarthCutGoal,
  type EarthDetail,
  type EarthStock,
  type EarthStockItem,
  type Id,
  type Project,
  createSeededIdGenerator,
  earthMaterialKey,
  effectiveRouteNodes,
  execute,
} from '@ed/core';
import { type EarthCutPlace, applyEarthCut } from '@ed/geometry';
import {
  EARTH_JOINT_FATAL,
  type EarthPoint,
  type EarthRun,
  earthRuns,
  earthingNetwork,
  protectionQty,
} from '@ed/services';
import { earthJointKey } from './earthing-purchase';

/** Jeden díl vodiče po rozdělení. */
export interface EarthPiece {
  no: number;
  /** Rozvinutá délka včetně přesahů. */
  mm: number;
  axisMm: number;
  lapMm: number;
  closed: boolean;
  bendDeg: number;
  edgeIds: Id[];
  /** Cesta od začátku ke konci. */
  points: EarthPoint[];
  /** Pořadí použité role nebo tyče; null = žádná nestačí. */
  bin: number | null;
}
export interface EarthBin {
  no: number;
  item: EarthStockItem;
  /** Délka, ze které se řeže; u dělení na míru skutečně koupená. */
  mm: number;
  pieces: number[];
  kerfMm: number;
  restMm: number;
  /** Zbytek je kratší než nejmenší využitelný. */
  waste: boolean;
}
export interface EarthCutTotals {
  pieces: number;
  joints: number;
  /** Nově kupované role a tyče. */
  bought: number;
  boughtMm: number;
  stockMm: number;
  usedMm: number;
  kerfMm: number;
  restMm: number;
  wasteMm: number;
  /** Cena délek; null = u některé chybí. */
  priceCzk: number | null;
  /** Cena spojů a jejich ochrany; null = některá chybí. */
  jointCzk: number | null;
}
/** tooLong = díl se nevejde do žádné délky, bend = ohyb přes mez, short = díl kratší než nejmenší. */
export interface EarthCutIssue {
  code: 'tooLong' | 'bend' | 'short';
  piece: number;
  missingMm?: number;
}
export interface EarthCut {
  material: string;
  stock: EarthStock | null;
  pieces: EarthPiece[];
  bins: EarthBin[];
  issues: EarthCutIssue[];
  /** Spoje, u kterých není zadaný přesah; počítají se bez něj. */
  noLap: Id[];
  totals: EarthCutTotals;
}

const EPS = 1e-6;
const STEPS = 12_000;

/** Vodiče sítě, které jde dělit, podle označení. */
export function earthMaterials(p: Project): string[] {
  const out = new Map<string, string>();
  for (const e of earthingNetwork(p).edges)
    if (e.material) {
      const key = earthMaterialKey(e.material);
      if (!out.has(key)) out.set(key, e.material);
    }
  return [...out.values()].sort((a, b) => a.localeCompare(b, 'cs'));
}
const stockOf = (p: Project, material: string) =>
  p.earthwork?.stock.find((x) => earthMaterialKey(x.material) === earthMaterialKey(material)) ??
  null;
const usable = (s: EarthStock | null) =>
  (s?.items ?? []).filter((x) => x.on && (x.kind !== 'rest' || (x.count ?? 0) > 0));

const compare = (a: readonly number[], b: readonly number[]) => {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > EPS) return a[i]! - b[i]!;
  return 0;
};

interface Bin {
  item: EarthStockItem;
  restMm: number;
  kerfMm: number;
  pieces: number[];
}
/** Vloží díl do kusu; řez se odečte, jen když po dílu něco zbude. */
function put(bin: Bin, piece: number, mm: number, kerf: number): Bin {
  if (bin.item.kind === 'metre') return { ...bin, restMm: 0, pieces: [...bin.pieces, piece] };
  const left = Math.max(0, bin.restMm - mm);
  const cut = Math.min(kerf, left);
  return {
    ...bin,
    restMm: left - cut,
    kerfMm: bin.kerfMm + cut,
    pieces: [...bin.pieces, piece],
  };
}
interface Load {
  bought: number;
  boughtMm: number;
  waste: number;
  price: number;
}
const loadOf = (bins: readonly Bin[], lengths: readonly number[], minRest: number): Load => {
  const out = { bought: 0, boughtMm: 0, waste: 0, price: 0 };
  for (const b of bins) {
    if (b.restMm < minRest) out.waste += b.restMm;
    if (b.item.kind === 'rest') continue;
    const mm = b.item.kind === 'metre' ? b.pieces.reduce((s, i) => s + lengths[i]!, 0) : b.item.mm;
    out.bought += 1;
    out.boughtMm += mm;
    out.price += (b.item.priceCzk ?? 0) * (b.item.kind === 'metre' ? mm / 1000 : 1);
  }
  return out;
};
const loadScore = (goal: EarthCutGoal, x: Load) =>
  goal === 'price'
    ? [x.price, x.bought, x.waste, x.boughtMm]
    : goal === 'buy'
      ? [x.boughtMm, x.bought, x.waste]
      : [x.bought, x.waste, x.boughtMm];

/** Otevřené kusy s místem, zbytky ze skladu a nové délky; každá možnost jednou. */
function sources(bins: readonly Bin[], items: readonly EarthStockItem[]) {
  const out: { at: number; bin: Bin }[] = [];
  const seen = new Set<string>();
  bins.forEach((bin, at) => {
    const key = bin.restMm.toFixed(3);
    if (bin.restMm <= EPS || seen.has(key)) return;
    seen.add(key);
    out.push({ at, bin });
  });
  for (const item of items) {
    if (item.kind === 'rest' && bins.filter((b) => b.item === item).length >= item.count!) continue;
    out.push({ at: -1, bin: { item, restMm: item.mm, kerfMm: 0, pieces: [] } });
  }
  return out;
}

/** Přiřadí hotové díly rolím a tyčím. Stejné zadání dá vždy stejný výsledek. */
function assign(lengths: readonly number[], s: EarthStock): { bins: Bin[]; left: number[] } {
  const items = usable(s);
  const longest = Math.max(0, ...items.map((x) => x.mm));
  const left = lengths.flatMap((mm, i) => (mm > longest + EPS ? [i] : []));
  const order = lengths
    .map((_, i) => i)
    .filter((i) => !left.includes(i))
    .sort((a, b) => lengths[b]! - lengths[a]! || a - b);
  const minRest = s.minRestMm ?? 0;
  let best: { bins: Bin[]; score: number[] } | null = null;
  let steps = 0;
  const search = (k: number, bins: Bin[]) => {
    if (++steps > STEPS) return;
    const load = loadOf(bins, lengths, minRest);
    if (best && compare(loadScore(s.goal, { ...load, waste: 0 }), best.score) >= 0) return;
    if (k === order.length) {
      const score = loadScore(s.goal, load);
      if (!best || compare(score, best.score) < 0) best = { bins, score };
      return;
    }
    const i = order[k]!;
    const mm = lengths[i]!;
    const fit = sources(bins, items)
      .filter((x) => x.bin.restMm >= mm - EPS)
      // nejdřív tam, kde zbude nejméně
      .sort((a, b) => Number(a.at < 0) - Number(b.at < 0) || a.bin.restMm - b.bin.restMm);
    for (const { at, bin } of fit) {
      const next = put(bin, i, mm, s.kerfMm);
      search(k + 1, at < 0 ? [...bins, next] : bins.map((b, j) => (j === at ? next : b)));
    }
  };
  search(0, []);
  // zbytky ze skladu nemusí stačit na všechny dlouhé díly
  if (!best && order.length) {
    const longestFirst = order[0]!;
    const rest = assign(
      lengths.map((mm, i) => (i === longestFirst ? 0 : mm)),
      s,
    );
    return {
      bins: rest.bins
        .map((b) => ({ ...b, pieces: b.pieces.filter((i) => i !== longestFirst) }))
        .filter((b) => b.pieces.length),
      left: [...new Set([...left, longestFirst, ...rest.left])].sort((a, b) => a - b),
    };
  }
  return { bins: (best as { bins: Bin[] } | null)?.bins ?? [], left };
}

function jointCost(p: Project, nodeIds: ReadonlySet<Id>): number | null {
  let sum = 0;
  for (const j of earthingNetwork(p).joints) {
    if (!nodeIds.has(j.nodeId)) continue;
    const price = jointPrice(p, j.detail, j.clamps.fitted);
    if (price === null) return null;
    sum += price;
  }
  return sum;
}

/** Díly jednoho vodiče podle skutečných spojů v síti a jejich přiřazení rolím a tyčím. */
export function earthingCut(p: Project, material: string): EarthCut {
  const key = earthMaterialKey(material);
  const net = earthingNetwork(p);
  const nodes = effectiveRouteNodes(p);
  const stock = stockOf(p, material);
  const own = earthRuns(p).filter((r) => r.material && earthMaterialKey(r.material) === key);
  const pieces = own.map((r, i): EarthPiece => ({
    no: i + 1,
    mm: r.mm + r.startLapMm + r.endLapMm,
    axisMm: r.mm,
    lapMm: r.startLapMm + r.endLapMm,
    closed: r.closed,
    bendDeg: r.bendDeg,
    edgeIds: r.edges.map((e) => e.id),
    points: r.nodeIds.map((id) => {
      const { floorId, x, y, zMm } = nodes[id]!;
      return { floorId, x, y, zMm: (p.floors[floorId]?.elevationMm ?? 0) + zMm };
    }),
    bin: null,
  }));
  const lengths = pieces.map((x) => x.mm);
  const issues: EarthCutIssue[] = [];
  const bins: EarthBin[] = [];
  if (stock && usable(stock).length) {
    const done = assign(lengths, stock);
    done.bins.forEach((b, i) => {
      const used = b.pieces.reduce((s, k) => s + lengths[k]!, 0);
      const metre = b.item.kind === 'metre';
      bins.push({
        no: i + 1,
        item: b.item,
        mm: metre ? used : b.item.mm,
        pieces: b.pieces.map((k) => k + 1),
        kerfMm: b.kerfMm,
        restMm: metre ? 0 : b.restMm,
        waste: b.restMm > EPS && b.restMm < (stock.minRestMm ?? 0),
      });
      for (const k of b.pieces) pieces[k]!.bin = i + 1;
    });
    const longest = Math.max(...usable(stock).map((x) => x.mm));
    for (const x of pieces) {
      const cap = Math.min(longest, stock.maxPieceMm ?? Infinity);
      if (x.bin === null || x.mm > cap + EPS)
        issues.push({ code: 'tooLong', piece: x.no, missingMm: Math.max(0, x.mm - cap) });
      if (stock.maxBendDeg !== null && x.bendDeg > stock.maxBendDeg + 0.01)
        issues.push({ code: 'bend', piece: x.no });
      if (stock.minPieceMm !== null && x.mm < stock.minPieceMm - EPS)
        issues.push({ code: 'short', piece: x.no });
    }
  }
  const ids = new Set(pieces.flatMap((x) => x.edgeIds));
  const joints = net.joints.filter((j) => j.edgeIds.some((e) => ids.has(e)));
  const fresh = bins.filter((b) => b.item.kind !== 'rest');
  const sum = (list: EarthBin[], f: (b: EarthBin) => number) => list.reduce((s, b) => s + f(b), 0);
  return {
    material,
    stock,
    pieces,
    bins,
    issues,
    noLap: joints.filter((j) => j.kind === 'splice' && !j.detail?.lapMm).map((j) => j.nodeId),
    totals: {
      pieces: pieces.length,
      joints: joints.length,
      bought: fresh.length,
      boughtMm: sum(fresh, (b) => b.mm),
      stockMm: sum(bins, (b) => b.mm) - sum(fresh, (b) => b.mm),
      usedMm: pieces.reduce((s, x) => s + (x.bin === null ? 0 : x.mm), 0),
      kerfMm: sum(bins, (b) => b.kerfMm),
      restMm: sum(bins, (b) => (b.waste ? 0 : b.restMm)),
      wasteMm: sum(bins, (b) => (b.waste ? b.restMm : 0)),
      priceCzk:
        fresh.length && fresh.every((b) => b.item.priceCzk !== null)
          ? sum(fresh, (b) => b.item.priceCzk! * (b.item.kind === 'metre' ? b.mm / 1000 : 1))
          : fresh.length || !bins.length
            ? null
            : 0,
      jointCzk: jointCost(p, new Set(joints.map((j) => j.nodeId))),
    },
  };
}

export interface EarthCutVariant {
  /** Cíle, kterým tato varianta vyhovuje nejlépe. */
  goals: EarthCutGoal[];
  joints: EarthCutPlace[];
  cut: EarthCut;
  /** Co je doložené: počet dílů, nebo díly i počet kupovaných kusů. */
  proven: 'none' | 'pieces' | 'all';
}
/**
 * stock = není vybraná žádná délka, lap = u podélného spoje chybí přesah, reach = na dosah nejdelšího
 * kusu není místo, kde spoj smí být, rests = zbytky ze skladu nestačí a nic se nekupuje, clamps =
 * provedení podélného spoje se svorkami nejde sestavit nebo nesplňuje požadavky.
 */
export interface EarthCutBlock {
  code: 'stock' | 'lap' | 'reach' | 'rests' | 'clamps';
  /** Kde nejde pokračovat a kolik délky chybí. */
  at?: EarthPoint;
  missingMm?: number;
}
export interface EarthCutProposal {
  variants: EarthCutVariant[];
  blocked: EarthCutBlock | null;
  /** Proč nejde vybrat nejnižší cenu. */
  noPrice: 'items' | 'joints' | null;
}

/** Vodič s místy, kde smí být konec překrytí. */
interface Line {
  run: EarthRun;
  spans: [number, number][];
  lap: number;
}
interface Path {
  line: Line;
  /** Poloha prvního spoje smyčky; null = vodič má konce. */
  start: number | null;
}
const lengthOf = ({ line, start }: Path) =>
  line.run.mm + (start === null ? line.run.startLapMm + line.run.endLapMm : line.lap);

function jointSpans(p: Project, run: EarthRun, s: EarthStock, lap: number): [number, number][] {
  const net = earthingNetwork(p);
  const joined = new Set(net.joints.map((j) => j.nodeId));
  const bent = new Set(net.passes.filter((x) => x.deg > 1).map((x) => x.nodeId));
  const banned = new Set(p.earthwork?.noJoint);
  const nodes = effectiveRouteNodes(p);
  const spans: [number, number][] = [];
  let at = 0;
  run.edges.forEach((e, i) => {
    const [from, to] = [at, at + e.mm];
    at = to;
    const edge = p.routeEdges[e.id]!;
    const [a, b] = [nodes[edge.a]!, nodes[edge.b]!];
    const flat = a.floorId === b.floorId && Math.hypot(a.x - b.x, a.y - b.y) >= 1;
    if (edge.locked || edge.laying === 'riser' || banned.has(e.id) || !flat) return;
    // svorka jiného spoje nesmí ležet v překrytí, u ohybu platí zadaná volná délka
    const gap = (node: Id) =>
      joined.has(node) ? Math.max(s.clearMm, lap, 1) : bent.has(node) ? s.clearMm : 0;
    const open = !run.closed && i === 0 ? 1 : 0;
    const shut = !run.closed && i === run.edges.length - 1 ? 1 : 0;
    const lo = from + gap(run.nodeIds[i]!) + lap + open;
    const hi = to - gap(run.nodeIds[i + 1]!) - shut;
    if (hi < lo - EPS) return;
    spans.push([lo, Math.max(lo, hi)]);
  });
  return spans;
}
/** Nejvzdálenější povolené místo spoje do vzdálenosti x. */
const lastPlace = (spans: readonly [number, number][], x: number) => {
  let out = -Infinity;
  for (const [lo, hi] of spans) if (lo <= x + EPS) out = Math.max(out, Math.min(hi, x));
  return out;
};
/** Smyčka od místa start: povolená místa v pořadí dalšího vedení. */
const spansFrom = ({ line, start }: Path): [number, number][] =>
  start === null
    ? line.spans
    : [
        ...line.spans.map(([a, b]): [number, number] => [a - start, b - start]),
        ...line.spans.map(([a, b]): [number, number] => [
          a - start + line.run.mm,
          b - start + line.run.mm,
        ]),
      ].flatMap(([a, b]): [number, number][] =>
        b > EPS && a < line.run.mm - EPS
          ? [[Math.max(a, EPS), Math.min(b, line.run.mm - EPS)]]
          : [],
      );

/** Nejméně dílů, když je každý až cap dlouhý. Dál než nejvzdálenější povolené místo dojít nejde. */
function fewest(path: Path, cap: number): number | { at: number; missingMm: number } {
  const { run, lap } = path.line;
  const spans = spansFrom(path);
  let x = 0;
  for (let n = 1; ; n++) {
    const head = path.start === null ? (n === 1 ? run.startLapMm : lap) : lap;
    const tail = path.start === null ? run.endLapMm : 0;
    if (run.mm - x + head + tail <= cap + EPS) return n;
    const next = lastPlace(spans, x + cap - head);
    if (next <= x + EPS) {
      const target = Math.min(
        run.mm + tail,
        ...spans.flatMap(([a, b]) => (b > x + EPS ? [Math.max(a, x + EPS)] : [])),
      );
      return { at: x, missingMm: Math.max(0, target - x + head - cap) };
    }
    x = next;
  }
}

/** Najde místa spojů. Vrátí varianty pro různé cíle, nic neukládá. */
export function proposeEarthCut(project: Project, material: string): EarthCutProposal {
  const none = (blocked: EarthCutBlock): EarthCutProposal => ({
    variants: [],
    blocked,
    noPrice: null,
  });
  const run = (p: Project, joints: EarthCutPlace[], goal?: EarthCutGoal) =>
    execute(p, applyEarthCut({ material, joints, ...(goal && { goal }) }), {
      ids: createSeededIdGenerator(1),
      // zkouška na kopii; do projektu návrh uloží až uživatel stejným příkazem
      actor: 'user',
    }).state;
  let p = run(project, []);
  const s = stockOf(p, material);
  const items = usable(s).sort((a, b) => b.mm - a.mm || (a.id < b.id ? -1 : 1));
  if (!s || !items.length) return none({ code: 'stock' });

  // ohyb přes mez musí být spoj
  const key = earthMaterialKey(material);
  const forced: EarthCutPlace[] = [];
  if (s.maxBendDeg !== null) {
    const net = earthingNetwork(p);
    const own = new Set(
      net.edges.flatMap((e) => (e.material && earthMaterialKey(e.material) === key ? [e.id] : [])),
    );
    const simple = new Set(net.bends.map((x) => x.nodeId));
    for (const x of net.passes)
      if (x.deg > s.maxBendDeg + 0.01 && own.has(x.edgeIds[0]) && simple.has(x.nodeId))
        forced.push({ nodeId: x.nodeId, over: x.edgeIds[1] });
    p = run(p, forced);
  }
  const detail = p.earthwork!.details.find((x) => x.id === p.earthwork!.defaults.splice);
  const lap = detail?.lapMm ?? null;
  const lines = earthRuns(p)
    .filter((r) => r.material && earthMaterialKey(r.material) === key)
    .map((r): Line => ({ run: r, lap: lap ?? 0, spans: jointSpans(p, r, s, lap ?? 0) }));
  const longest = Math.min(items[0]!.mm, s.maxPieceMm ?? Infinity);

  const nodes = effectiveRouteNodes(p);
  const pointAt = (r: EarthRun, x: number): EarthPoint => {
    let from = 0;
    const i = Math.max(
      0,
      r.edges.findIndex((e) => {
        const hit = x <= from + e.mm + EPS;
        if (!hit) from += e.mm;
        return hit;
      }),
    );
    const t = Math.min(1, (x - from) / r.edges[i]!.mm);
    const [a, b] = [nodes[r.nodeIds[i]!]!, nodes[r.nodeIds[i + 1]!]!];
    return {
      floorId: a.floorId,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      zMm: (p.floors[a.floorId]?.elevationMm ?? 0) + a.zMm + (b.zMm - a.zMm) * t,
    };
  };

  // smyčka: posouváním všech spojů najednou se vždy některý dostane na konec povoleného místa
  let blocked: EarthCutBlock | null = null;
  const choices = lines.map((line): Path[] => {
    const starts: Path[] = line.run.closed
      ? [...new Set(line.spans.map(([, b]) => b % line.run.mm))].map((start) => ({ line, start }))
      : [{ line, start: null }];
    const rated = starts.map((path) => ({ path, n: fewest(path, longest) }));
    const ok = rated.filter((x): x is { path: Path; n: number } => typeof x.n === 'number');
    if (!ok.length) {
      const bad = rated.flatMap((x) => (typeof x.n === 'number' ? [] : [{ ...x.n, ...x.path }]));
      bad.sort((a, b) => a.missingMm - b.missingMm);
      const first = bad[0];
      blocked ??= first
        ? {
            code: 'reach',
            at: pointAt(line.run, ((first.start ?? 0) + first.at) % (line.run.mm + EPS)),
            missingMm: first.missingMm,
          }
        : { code: 'reach', at: pointAt(line.run, 0) };
      return [];
    }
    const min = Math.min(...ok.map((x) => x.n));
    if ((min > 1 || line.run.closed) && lap === null) blocked ??= { code: 'lap' };
    return ok
      .filter((x) => x.n === min)
      .slice(0, 6)
      .map((x) => x.path);
  });
  if (blocked) return none(blocked);
  const least = choices.map((c) => fewest(c[0]!, longest) as number);
  const minPieces = least.reduce((sum, n) => sum + n, 0);

  const cost = jointPrice(p, detail);
  const noPrice = items.some((x) => x.kind !== 'rest' && x.priceCzk === null)
    ? 'items'
    : cost === null
      ? 'joints'
      : null;
  const minRest = s.minRestMm ?? 0;

  /** Omezené úplné hledání: který vodič, z kterého kusu a kam až. */
  const search = (goal: EarthCutGoal, paths: Path[]) => {
    const rank = (pieces: number, joints: number, load: Load) =>
      goal === 'price'
        ? [load.price + joints * (cost ?? 0), pieces, load.bought, load.waste]
        : goal === 'buy'
          ? [load.boughtMm, pieces, load.bought, load.waste]
          : [pieces, load.bought, load.waste, load.boughtMm];
    const rest = paths.map((path) => fewest(path, longest) as number);
    const after = rest.map((_, i) => rest.slice(i + 1).reduce((a, b) => a + b, 0));
    const spans = paths.map(spansFrom);
    let best: { score: number[]; cuts: number[][] } | null = null;
    let steps = 0;
    const go = (i: number, x: number, bins: Bin[], lengths: number[], cuts: number[][]) => {
      if (++steps > STEPS) return;
      const joints = cuts.reduce((sum, c) => sum + c.length, 0);
      const load = loadOf(bins, lengths, minRest);
      const path = paths[i];
      const least = path ? lengths.length + 1 + after[i]! : lengths.length;
      const score = rank(least, joints, path ? { ...load, waste: 0 } : load);
      if (best && compare(score, best.score) >= 0) return;
      if (!path) {
        best = { score, cuts };
        return;
      }
      const { run: r, lap: over } = path.line;
      const head = path.start === null && x === 0 ? r.startLapMm : over;
      const tail = path.start === null ? r.endLapMm : 0;
      const whole = r.mm - x + head + tail;
      const list = sources(bins, items).sort((a, b) => {
        // delší dosah dřív, z těch, kam se vejde celý zbytek, ten nejkratší
        const [fa, fb] = [a, b].map((v) => v.bin.restMm >= whole - EPS);
        if (fa !== fb) return fa ? -1 : 1;
        const open = Number(a.at < 0) - Number(b.at < 0);
        return fa ? open || a.bin.restMm - b.bin.restMm : b.bin.restMm - a.bin.restMm || open;
      });
      for (const { at, bin } of list) {
        const cap = Math.min(bin.restMm, s.maxPieceMm ?? Infinity);
        const next = (mm: number, to: number | null) => {
          const loaded = put(bin, lengths.length, mm, s.kerfMm);
          const all = at < 0 ? [...bins, loaded] : bins.map((b, j) => (j === at ? loaded : b));
          if (to === null) go(i + 1, 0, all, [...lengths, mm], cuts);
          else
            go(
              i,
              to,
              all,
              [...lengths, mm],
              cuts.map((c, j) => (j === i ? [...c, to] : c)),
            );
        };
        if (whole <= cap + EPS) {
          next(whole, null);
          continue;
        }
        const reach = x + cap - head;
        const far = lastPlace(spans[i]!, reach);
        const tries = [far];
        // poslední díl nesmí vyjít kratší, než dovoluje pravidlo
        if (s.minPieceMm !== null && r.mm - far + over + tail < s.minPieceMm)
          tries[0] = lastPlace(spans[i]!, Math.min(reach, r.mm + over + tail - s.minPieceMm));
        for (const to of tries)
          if (to > x + EPS && to - x + head >= (s.minPieceMm ?? 0) - EPS) next(to - x + head, to);
      }
    };
    go(
      0,
      0,
      [],
      [],
      paths.map(() => []),
    );
    return best as { score: number[]; cuts: number[][] } | null;
  };

  const places = (paths: Path[], cuts: number[][]): EarthCutPlace[] =>
    paths.flatMap((path, i) => {
      const { run: r } = path.line;
      const all =
        path.start === null ? cuts[i]! : [0, ...cuts[i]!].map((x) => (x + path.start!) % r.mm);
      return all.map((x): EarthCutPlace => {
        let from = 0;
        for (let k = 0; k < r.edges.length; k++) {
          const e = r.edges[k]!;
          if (x > from + e.mm + 0.5) {
            from += e.mm;
            continue;
          }
          // přesah nese díl, který spojem začíná
          if (Math.abs(x - from) <= 0.5) return { nodeId: r.nodeIds[k]!, over: e.id };
          if (Math.abs(x - from - e.mm) <= 0.5) {
            const next = r.edges[(k + 1) % r.edges.length]!;
            return { nodeId: r.nodeIds[k + 1]!, over: next.id };
          }
          return {
            edgeId: e.id,
            atMm: e.reverse ? from + e.mm - x : x - from,
            over: e.reverse ? 'a' : 'b',
          };
        }
        return { nodeId: r.nodeIds[0]!, over: r.edges[0]!.id };
      });
    });

  // pořadí vodičů mění, kam se vejdou konce
  const long = lines
    .map((_, i) => i)
    .sort((a, b) => lengthOf(choices[b]![0]!) - lengthOf(choices[a]![0]!) || a - b);
  const orders = [long, [...long].reverse(), ...long.slice(1, 5).map((i) => front(long, i))];
  const loops = choices.reduce((n, c) => Math.max(n, c.length), 1);
  const found = new Map<string, EarthCutVariant>();
  let bad = false;
  const goals = (['parts', 'buy', 'price'] as const).filter((g) => g !== 'price' || !noPrice);
  for (const goal of goals) {
    let best: { score: number[]; joints: EarthCutPlace[] } | null = null;
    for (let k = 0; k < loops; k++)
      for (const order of new Set(orders.map((o) => o.join()))) {
        const paths = order
          .split(',')
          .filter(Boolean)
          .map((i) => choices[Number(i)]![k % choices[Number(i)]!.length]!);
        const hit = search(goal, paths);
        if (hit && (!best || compare(hit.score, best.score) < 0))
          best = { score: hit.score, joints: places(paths, hit.cuts) };
      }
    if (!best) continue;
    const joints = [...forced, ...best.joints];
    const done = run(p, joints, goal);
    const cut = earthingCut(done, material);
    if (cut.pieces.some((x) => x.bin === null)) continue;
    // nesestavitelný spoj se nenabídne ani s nejlepším dělením
    const wrong = earthingNetwork(done).joints.some(
      (j) =>
        done.earthwork?.joints[j.nodeId]?.auto &&
        j.issues.some((k) => EARTH_JOINT_FATAL.includes(k)),
    );
    if (wrong) {
      bad = true;
      continue;
    }
    const t = cut.totals;
    const id = [t.pieces, t.joints, t.bought, t.boughtMm.toFixed(0), t.wasteMm.toFixed(0)].join();
    const same = found.get(id);
    if (same) {
      same.goals.push(goal);
      continue;
    }
    // méně kupovaných kusů nestačí ani na rozvinutou délku při nejmenším počtu spojů
    const need = cut.pieces.reduce((sum, x) => sum + x.mm, 0);
    const rests = items.reduce((sum, x) => sum + (x.kind === 'rest' ? x.mm * x.count! : 0), 0);
    const most = Math.max(0, ...items.map((x) => (x.kind === 'rest' ? 0 : x.mm)));
    const fewestBuy = most ? Math.max(0, Math.ceil((need - rests) / most - 1e-9)) : 0;
    const least = t.pieces === minPieces;
    found.set(id, {
      goals: [goal],
      joints,
      cut,
      proven: !least ? 'none' : t.bought === fewestBuy ? 'all' : 'pieces',
    });
  }
  if (!found.size) return none({ code: bad ? 'clamps' : 'rests' });
  return { variants: [...found.values()], blocked: null, noPrice };
}
const front = (list: number[], i: number) => [i, ...list.filter((x) => x !== i)];

/** Cena jednoho spoje s ochranou; null = něco chybí. */
function jointPrice(
  p: Project,
  detail: EarthDetail | null | undefined,
  clamps = detail?.clamp?.count ?? 0,
): number | null {
  if (!detail || detail.protection.kind === 'unset') return null;
  let sum = 0;
  if (detail.clamp) {
    const { name, code } = detail.clamp;
    const price = p.materialPricesCzk?.[earthJointKey('clamp', name, code, 'ks')];
    if (price === undefined) return null;
    sum += price * clamps;
  }
  if (detail.protection.kind === 'product') {
    const { name, unit } = detail.protection;
    const qty = protectionQty(detail);
    const price = p.materialPricesCzk?.[earthJointKey('protection', name, '', unit)];
    if (price === undefined || qty === null) return null;
    sum += (price * qty) / (unit === 'g' ? 1000 : 1);
  }
  return sum;
}
