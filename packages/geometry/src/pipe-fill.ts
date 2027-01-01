import {
  type Id,
  type PipeProduct,
  type PipeRun,
  type PipeTarget,
  type Pipework,
  type Project,
  effectiveRouteNodes,
  isPipeStick,
} from '@ed/core';
import { pipeLeftAfterCut, pipeRestWaste, pipeStockBalance } from './pipe-bill';
import {
  type PipePartInput,
  pipeExit,
  pipeMateAt,
  pipeOwnEnd,
  pipePartEnds,
} from './pipe-commands';
import {
  PIPE_FIT_MM,
  type PipeMate,
  type V3,
  gapTo,
  pipeAssemblies,
  pipeInsertion,
  pipeLocalEnds,
  pipeStartFrame,
  pipeTargetPoint,
  placePipe,
} from './pipes';

/**
 * joints = nejméně spojů, pak řezů a odpadu; price = nejlevnější, jen při úplných cenách;
 * rests = co nejméně nově koupených metrů s využitím zbytků.
 */
export type PipeFillGoal = 'joints' | 'price' | 'rests';
export type PipeFillReason =
  /** Není výrobek trubky se správným profilem, délkou a hloubkou hrdla. */
  | 'noPipe'
  /** Cíl leží stranou nebo výš a žádné koleno ho nedosáhne. */
  | 'offset'
  /** Místo mezi konci je kratší než nejkratší povolený kus. */
  | 'short'
  /** Délku nejde složit bez řezu, který výrobce nedovoluje. */
  | 'cut'
  | 'target'
  /** Pro lom trasy není koleno s tímto úhlem. */
  | 'angle'
  | 'branch';
interface Candidate {
  wasteMm: number;
  goal: PipeFillGoal;
  parts: PipePartInput[];
  joints: number;
  cuts: number;
  /** Nově koupená délka a z ní zbytek po řezu, mm. */
  boughtMm: number;
  restMm: number;
  /** Cena výrobků; null = některá cena chybí. */
  priceCzk: number | null;
}
export interface PipeFillPlan extends Candidate {
  /** Rozdíl proti první nabídce. Záporná hodnota znamená úsporu. */
  delta: { joints: number; cuts: number; boughtMm: number; priceCzk: number | null } | null;
  minimumProven: false;
}
interface PipeNear {
  shortByMm: number | null;
  overByMm: number | null;
}
export interface PipeFill {
  /** Orientační rozdíl pro nové přímé trubky bez skladových zbytků, bez příkazu k vložení. */
  nearest?: PipeNear;
  plans: PipeFillPlan[];
  reason: PipeFillReason | null;
  /** Co chybí do cíle ve směru konce, stranou a výškově. */
  gap: { alongMm: number; sideMm: number; upMm: number } | null;
}
export type PipePrices = (x: PipeProduct) => number | null;

interface Option {
  add: number;
  joints: number;
  /** O kolik nejvíc jde kus zkrátit. */
  trim: number;
  bought: number;
  price: number | null;
  make: (trimMm: number) => PipePartInput[];
}
/** Zbytky, které ještě nikdo nepoužil: ze skladu a po řezech v sestavách. */
export function freePipeRests(
  p: Project,
): { from: { kind: 'part' | 'stock'; id: Id }; productId: Id; lengthMm: number; count: number }[] {
  const work = p.pipework;
  if (!work) return [];
  const parts = work.runs.flatMap((r) => r.parts);
  const used = (kind: 'part' | 'stock', id: Id) =>
    parts.filter((x) => x.from?.kind === kind && x.from.id === id);
  const stock = pipeStockBalance(p).map((s) => ({
    from: { kind: 'stock' as const, id: s.id },
    productId: s.productId,
    lengthMm: s.lengthMm,
    count: s.available,
  }));
  const offcuts = parts.flatMap((x) => {
    if (!x.trimMm || x.plainMm !== null) return [];
    const spent = used('part', x.id).reduce((s, v) => s + v.plainMm! + work.cut.kerfMm, 0);
    const lengthMm = x.trimMm - work.cut.kerfMm - spent;
    return [
      { from: { kind: 'part' as const, id: x.id }, productId: x.productId, lengthMm, count: 1 },
    ];
  });
  return [...stock, ...offcuts].filter(
    (x) => x.count > 0 && x.lengthMm > 1 && !pipeRestWaste(x.lengthMm, work.cut.minRestMm),
  );
}

const STEP = 10;
/** Nejlepší složení přesné délky z přímých kusů; nejvýš jeden kus se zkrátí. */
function straight(
  options: Option[],
  rests: Option[],
  needMm: number,
  goal: PipeFillGoal,
  nearest?: PipeNear,
) {
  type Best = { cost: number[]; parts: PipePartInput[]; joints: number; cuts: number };
  if (Math.abs(needMm) < 0.05)
    return { cost: [0, 0, 0, 0], parts: [], joints: 0, cuts: 0, bought: 0, price: 0 };
  if (needMm < 0) return null;
  const size = Math.floor(needMm * STEP + 0.5);
  const weight = (o: Option) =>
    goal === 'joints' ? o.joints : goal === 'price' ? o.price! : o.bought;
  // nejmenší cena a počet spojů pro každý součet celých kusů
  const first = new Float64Array(size + 1).fill(Infinity);
  const second = new Float64Array(size + 1).fill(Infinity);
  const via = new Int16Array(size + 1).fill(-1);
  first[0] = second[0] = 0;
  const units = options.map((o) => Math.round(o.add * STEP));
  for (let s = 1; s <= size; s++)
    for (const [i, u] of units.entries()) {
      if (u <= 0 || u > s || first[s - u] === Infinity) continue;
      const a = first[s - u]! + weight(options[i]!);
      const b = second[s - u]! + options[i]!.joints;
      if (a < first[s]! - 1e-9 || (a < first[s]! + 1e-9 && b < second[s]!)) {
        first[s] = a;
        second[s] = b;
        via[s] = i;
      }
    }
  const whole = (sum: number) => {
    const list: Option[] = [];
    for (let s = sum; s > 0; s -= units[via[s]!]!) list.push(options[via[s]!]!);
    return list;
  };
  let best: (Best & { bought: number; price: number | null }) | null = null;
  const consider = (sum: number, extra: Option[], cut: { o: Option; trim: number } | null) => {
    if (sum < 0 || sum > size || first[sum] === Infinity) return;
    const all = [...extra, ...(cut ? [cut.o] : [])];
    const cost = [
      first[sum]! + all.reduce((s, o) => s + weight(o), 0),
      second[sum]! + all.reduce((s, o) => s + o.joints, 0),
      cut ? 1 : 0,
      cut?.trim ?? 0,
    ];
    if (best) {
      const i = cost.findIndex((v, k) => Math.abs(v - best!.cost[k]!) > 1e-6);
      if (i < 0 || cost[i]! > best.cost[i]!) return;
    }
    const body = whole(sum);
    const list = [...body, ...all];
    const prices = list.map((o) => o.price);
    best = {
      cost,
      parts: [
        ...[...body].sort((a, b) => b.add - a.add).flatMap((o) => o.make(0)),
        ...extra.flatMap((o) => o.make(0)),
        ...(cut ? cut.o.make(cut.trim) : []),
      ],
      joints: list.reduce((s, o) => s + o.joints, 0),
      cuts: cut ? 1 : 0,
      bought: list.reduce((s, o) => s + o.bought, 0),

      price: prices.some((v) => v === null) ? null : prices.reduce<number>((s, v) => s + v!, 0),
    };
  };
  const sets: Option[][] = [[]];
  rests.forEach((a, i) => {
    sets.push([a]);
    for (const b of rests.slice(i + 1)) sets.push([a, b]);
  });
  for (const set of sets) {
    const taken = set.reduce((s, o) => s + Math.round(o.add * STEP), 0);
    if (taken <= size) consider(size - taken, set, null);
    const cuttable = [...options, ...set].filter((o) => o.trim > 0);
    for (const o of cuttable) {
      const extra = set.filter((x) => x !== o);
      const base = extra.reduce((s, x) => s + Math.round(x.add * STEP), 0);
      const full = Math.round(o.add * STEP);
      // zkrácený kus doplní rozdíl mezi celými kusy a cílem
      const from = Math.max(0, size - base - full + 1);
      const to = size - base - Math.max(1, Math.round((o.add - o.trim) * STEP));
      for (let sum = from; sum <= to; sum++)
        if (first[sum] !== Infinity)
          consider(sum, extra, { o, trim: base / STEP + sum / STEP + o.add - needMm });
    }
  }
  if (!best && nearest) {
    // Znovu použijeme dosažitelné součty. Poslední kus může být celý nebo
    // zkrácený na přípustné minimum. Úseky kratší než cíl vyplníme celými kusy.
    for (let n = size; n >= 0; n--) {
      if (first[n] === Infinity) continue;
      if (n > 0 && nearest.shortByMm === null && n / STEP < needMm)
        nearest.shortByMm = needMm - n / STEP;
      for (const o of options) {
        const excess = n / STEP + o.add - o.trim - needMm;
        if (excess > 0 && (nearest.overByMm === null || excess < nearest.overByMm))
          nearest.overByMm = excess;
      }
    }
  }
  return best as (Best & { bought: number; price: number | null }) | null;
}

interface Kit {
  work: Pipework;
  run: PipeRun;
  prices: PipePrices;
  profiles: Map<Id, Pipework['profiles'][number]>;
  allowed: (x: PipeProduct) => boolean;
  rests: ReturnType<typeof freePipeRests>;
}
/** Přímé kusy pro spoj daného typu, s přírůstkem délky po zasunutí. */
function optionsFor(kit: Kit, spec: NonNullable<PipeMate['spec']>, goal: PipeFillGoal) {
  const { work, run, prices } = kit;
  const profile = kit.profiles.get(spec.profileId) ?? null;
  const min = work.cut.minPieceMm ?? 0;
  const sticks = work.products.filter((x) => isPipeStick(x.family) && kit.allowed(x));
  const insertion = (x: PipeProduct, own: number) => {
    const mine = x.ends[own]!;
    if (mine.joint === 'spigot' && x.dims.lengthKind === 'laid') return 0;
    return pipeInsertion(profile, (mine.joint === 'socket' ? mine : spec) as never, false);
  };
  const options = sticks.flatMap((x): Option[] => {
    const own = pipeOwnEnd(x, spec, run.from);
    if (own === null || x.dims.lengthMm === null) return [];
    const insert = insertion(x, own);
    if (insert === null) return [];
    const add = x.dims.lengthMm - insert;
    const price = prices(x);
    if (add <= 0 || (goal === 'price' && price === null)) return [];
    const keep = Math.max(min, insert + 1);
    return [
      {
        ...{ add, joints: 1, price, bought: x.dims.lengthMm },
        trim: x.ends.some((e) => e.cut) ? Math.max(0, x.dims.lengthMm - keep) : 0,
        make: (trimMm) => [{ productId: x.id, own, ...(trimMm > 1e-6 && { trimMm }) }],
      },
    ];
  });
  if (goal !== 'rests' || !work.cut.reuse) return { options, rests: [] };
  // kus bez hrdla potřebuje spojku, aby trasa mohla pokračovat stejným typem konce
  const coupling = work.products.find(
    (x) =>
      (x.family === 'coupling' || x.family === 'sleeve') &&
      kit.allowed(x) &&
      x.dims.lengthMm !== null &&
      x.ends.every((e) => e.joint === 'socket' && e.profileId === spec.profileId),
  );
  const gap = coupling && pipeInsertion(profile, coupling.ends[0]!, false);
  const own = pipeInsertion(profile, spec as never, false);
  const rests =
    !coupling || gap == null || own === null
      ? []
      : kit.rests
          .filter((r) => sticks.some((x) => x.id === r.productId))
          .flatMap((r) => Array.from({ length: Math.min(r.count, 3) }, () => r))
          .slice(0, 12)
          .flatMap((r): Option[] => {
            const piece = (trimMm: number) => ({
              ...{ productId: r.productId, plainMm: r.lengthMm - trimMm, from: r.from },
            });
            const couple = { productId: coupling.id };
            const add =
              r.lengthMm + coupling.dims.lengthMm! - gap - (spec.joint === 'socket' ? own : gap);
            const keep = Math.max(min, 2 * gap + 1);
            if (r.lengthMm < keep || add <= 0) return [];
            return [
              {
                ...{ add, joints: 2, bought: 0, price: prices(coupling) },
                trim: r.lengthMm - keep,
                make: (trimMm) =>
                  spec.joint === 'socket'
                    ? [{ ...piece(trimMm), exit: 1 }, couple]
                    : [couple, { ...piece(trimMm), exit: 1 }],
              },
            ];
          });
  return { options, rests };
}

const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Kde skončí poslední z dílů, když se navážou na daný konec. */
function walk(kit: Kit, from: PipeMate, parts: PipePartInput[]): PipeMate {
  let mate = from;
  for (const x of parts) {
    const product = kit.work.products.find((v) => v.id === x.productId)!;
    const plainMm = x.plainMm ?? null;
    const own = x.own ?? pipeOwnEnd(product, mate.spec, kit.run.from, plainMm)!;
    const placed = placePipe(
      product,
      { own, plainMm, rollDeg: x.rollDeg ?? 0, trimMm: x.trimMm ?? 0 },
      mate,
      kit.profiles,
    );
    mate = placed.ends[x.exit ?? pipeExit(product, own)!]!;
  }
  return mate;
}
function kitFor(p: Project, run: PipeRun, prices: PipePrices, productIds?: readonly Id[]): Kit {
  const work = p.pipework!;
  return {
    ...{ work, run, prices },
    profiles: new Map(work.profiles.map((x) => [x.id, x])),
    allowed: (x) => x.uses.includes(run.use) && (!productIds || productIds.includes(x.id)),
    rests: freePipeRests(p),
  };
}
type Straight = NonNullable<ReturnType<typeof straight>>;
/** Rovný kus dané délky od konce; přesný zbytek po zaokrouhlení srovná poslední řez. */
function line(
  kit: Kit,
  from: PipeMate,
  needMm: number,
  goal: PipeFillGoal,
  nearest?: PipeNear,
): Straight | null {
  if (!from.spec) return null;
  const { options, rests } = optionsFor(kit, from.spec, goal);
  const found = straight(options, rests, needMm, goal, nearest);
  const lastCut = found?.parts.filter((x) => x.trimMm || x.plainMm).at(-1);
  if (!found || !lastCut) return found;
  const end = walk(kit, from, found.parts);
  const off = dot(minus(end.at, from.at), from.dir) - needMm;
  if (lastCut.trimMm) lastCut.trimMm += off;
  else if (lastCut.plainMm) lastCut.plainMm -= off;
  return found;
}
const join = (goal: PipeFillGoal, kit: Kit, bits: (Straight | PipePartInput)[]): Candidate => {
  const sum = (f: (x: Straight) => number, own = 0) =>
    bits.reduce((s, x) => s + ('cost' in x ? f(x) : own), 0);
  const prices = bits.map((x) =>
    'cost' in x ? x.price : kit.prices(kit.work.products.find((v) => v.id === x.productId)!),
  );
  const parts = bits.flatMap((x) => ('cost' in x ? x.parts : [x]));
  const rests = parts.map((part) => pipeLeftAfterCut(part.trimMm ?? 0, kit.work.cut.kerfMm));
  return {
    goal,
    parts,
    joints: sum((x) => x.joints, 1),
    cuts: sum((x) => x.cuts),
    boughtMm: sum((x) => x.bought),
    restMm: rests.reduce((n, v) => n + v, 0),
    wasteMm: rests.reduce((n, v) => (pipeRestWaste(v, kit.work.cut.minRestMm) ? n + v : n), 0),
    priceCzk: prices.some((v) => v === null) ? null : prices.reduce<number>((s, v) => s + v!, 0),
  };
};
const goalsFor = (kit: Kit): PipeFillGoal[] => [
  'joints',
  'price',
  ...(kit.work.cut.reuse && kit.rests.length ? (['rests'] as const) : []),
];
const distinct = (plans: Candidate[]) =>
  plans.filter(
    (x, i) =>
      plans.findIndex((v) => JSON.stringify(v.parts) === JSON.stringify(x.parts)) === i &&
      // levnější varianta má smysl, jen když opravdu ušetří
      (x.goal !== 'price' ||
        (x.priceCzk !== null && plans[0]!.priceCzk !== null && x.priceCzk < plans[0]!.priceCzk)) &&
      (x.goal !== 'rests' || x.boughtMm < plans[0]!.boughtMm),
  );

/** Najde díly mezi volným koncem a cílem. Nic nemění, vrací varianty k výběru. */
export function proposePipeFill(
  p: Project,
  x: {
    runId: Id;
    on: { partId: Id; end: number } | null;
    target: PipeTarget;
    productIds?: readonly Id[] | undefined;
  },
  prices: PipePrices = () => null,
): PipeFill {
  const none = (reason: PipeFillReason, gap: PipeFill['gap'] = null): PipeFill => ({
    ...{ plans: [], reason, gap },
  });
  const all = pipeAssemblies(p);
  const a = all.find((v) => v.run.id === x.runId);
  const mate = a && pipeMateAt(a, x.on, p.floors[a.run.floorId]!.elevationMm);
  const goal = a && pipeTargetPoint(p, a.run.floorId, x.target, all);
  if (!a || !mate || !goal) return none('target');
  const kit = kitFor(p, a.run, prices, x.productIds);
  if (!mate.spec) return none('noPipe');
  let to: V3 = [goal.x, goal.y, goal.z ?? mate.at[2]];
  if (goal.end) {
    // konec druhé sestavy: čelo má ležet v hloubce zasunutí
    const { spec, profile, dir } = goal.end;
    const socket = spec.joint === 'socket' ? spec : mate.spec;
    const insert = pipeInsertion(profile, socket as never, false);
    if (insert === null) return none('noPipe');
    to = [to[0] - dir[0] * insert, to[1] - dir[1] * insert, to[2] - dir[2] * insert];
  }
  const gap = gapTo(mate.at, mate.dir, to);
  const { options } = optionsFor(kit, mate.spec, 'joints');
  if (!options.length) return none('noPipe', gap);
  const rest = minus(to, mate.at);
  const along = dot(rest, mate.dir);
  const off = Math.hypot(...minus(rest, scale(mate.dir, along)));
  const plans: Candidate[] = [];
  const nearest: PipeNear = { shortByMm: null, overByMm: null };
  let reason: PipeFillReason = along < 1 ? 'short' : 'cut';
  for (const g of goalsFor(kit)) {
    if (off <= 1) {
      const found = line(kit, mate, along, g, g === 'joints' ? nearest : undefined);
      if (found) plans.push(join(g, kit, [found]));
      else if (along < Math.min(...options.map((o) => o.add - o.trim))) reason = 'short';
      continue;
    }
    const best = dogleg(kit, mate, rest, along, off, g);
    if (best) plans.push(best);
    else reason = 'offset';
  }
  if (!plans.length) {
    const failure = none(reason, gap);
    if (nearest.shortByMm !== null || nearest.overByMm !== null) failure.nearest = nearest;
    return failure;
  }
  // cenová varianta smí být první, jen když varianta s nejméně spoji není
  const base = plans[0]!;
  const choices = base.goal === 'joints' ? distinct(plans) : plans;
  return {
    plans: choices.map((x) => ({
      ...x,
      minimumProven: false,
      delta:
        x === base
          ? null
          : {
              joints: x.joints - base.joints,
              cuts: x.cuts - base.cuts,
              boughtMm: x.boughtMm - base.boughtMm,
              priceCzk:
                x.priceCzk === null || base.priceCzk === null ? null : x.priceCzk - base.priceCzk,
            },
    })),
    reason: null,
    gap,
  };
}

/** Každý kus bez hrdla lze přidělit jen jednou, včetně odřezků z jiné větve. */
function remainingKit(kit: Kit, used: Straight): Kit {
  const rests = kit.rests
    .map((r) => ({
      ...r,
      count:
        r.count -
        used.parts.filter((p) => p.from?.kind === r.from.kind && p.from.id === r.from.id).length,
    }))
    .filter((r) => r.count > 0);
  return { ...kit, rests };
}
const scale = (v: V3, k: number): V3 => [v[0] * k, v[1] * k, v[2] * k];

/** Dvě stejná kolena proti sobě a šikmý kus mezi nimi; směr osy za nimi se nezmění. */
function dogleg(
  kit: Kit,
  mate: PipeMate,
  rest: V3,
  along: number,
  off: number,
  goal: PipeFillGoal,
) {
  let best: Candidate | null = null;
  const side = scale(minus(rest, scale(mate.dir, along)), 1 / off);
  for (const elbow of kit.work.products) {
    if (elbow.family !== 'elbow' || !kit.allowed(elbow) || pipeLocalEnds(elbow).gaps.length)
      continue;
    const own = pipeOwnEnd(elbow, mate.spec, kit.run.from);
    const angle = elbow.dims.angleDeg!;
    if (own === null || angle >= 90) continue;
    // natočení, při kterém výstup míří na stranu cíle
    const at = (rollDeg: number) => walk(kit, mate, [{ productId: elbow.id, own, rollDeg }]).dir;
    const roll = (Math.atan2(dot(at(90), side), dot(at(0), side)) * 180) / Math.PI;
    const first = { productId: elbow.id, own, rollDeg: roll };
    const back = { productId: elbow.id, own, rollDeg: 180 };
    const near = walk(kit, mate, [first, back]);
    if (dot(near.dir, mate.dir) < 1 - 1e-9) continue;
    const base = minus(near.at, mate.at);
    const sin = Math.sin((angle * Math.PI) / 180);
    const slant = (off - dot(base, side)) / sin;
    const straightMm = along - dot(base, mate.dir) - slant * Math.cos((angle * Math.PI) / 180);
    if (slant < -0.05 || straightMm < -0.05) continue;
    const start = walk(kit, mate, [first]);
    // Zkusit obě pořadí rezervace. Delší kus může být potřebnější za druhým kolenem.
    for (const tailFirst of goal === 'rests' ? [false, true] : [false]) {
      const one = tailFirst ? line(kit, near, straightMm, goal) : line(kit, start, slant, goal);
      if (!one) continue;
      const available = goal === 'rests' ? remainingKit(kit, one) : kit;
      const two = tailFirst
        ? line(available, start, slant, goal)
        : line(available, near, straightMm, goal);
      if (!two) continue;
      const plan = join(goal, kit, [first, tailFirst ? two : one, back, tailFirst ? one : two]);
      const rank = (x: Candidate) => [
        goal === 'price' ? (x.priceCzk ?? Infinity) : goal === 'rests' ? x.boughtMm : x.joints,
        x.joints,
        x.cuts,
        x.restMm,
      ];
      if (!best) {
        best = plan;
        continue;
      }
      const before = rank(best);
      const after = rank(plan);
      const i = after.findIndex((v, k) => Math.abs(v - before[k]!) > 1e-6);
      if (i >= 0 && after[i]! < before[i]!) best = plan;
    }
  }
  return best;
}

export interface PipeRouteSplit {
  wasteMm: number;
  extension: { runId: Id; on: { partId: Id; end: number }; replaceEdges: Id[] } | null;
  boughtMm: number;
  restMm: number;
  /** Úseky zvolené trasy, které ve výkazu dál zůstávají odhadem. */
  estimatedEdgeIds: Id[];
  run: Pick<
    PipeRun,
    'floorId' | 'start' | 'from' | 'startEnd' | 'startTarget' | 'replaces' | 'use'
  >;
  parts: PipePartInput[];
  /** Kam až se podařilo dojít a proč ne dál. */
  stop: { reason: PipeFillReason; nodeId: Id; angleDeg?: number } | null;
  /** O kolik konec sestavy nesedí s koncem trasy. */
  gap: { alongMm: number; sideMm: number; upMm: number } | null;
  joints: number;
  cuts: number;
  priceCzk: number | null;
}
/** Nejvyšší rozdíl úhlu kolena a lomu trasy; konec se vždy porovná s cílem. */
const ANGLE_TOLERANCE = 1;
export function remainingPipeEdges(p: Project, routeId: Id) {
  const taken = new Set(p.pipework?.runs.flatMap((r) => r.replaces));
  return Object.values(p.routeEdges).filter((e) => e.routeId === routeId && !taken.has(e.id));
}

/** Rozloží nakreslenou trasu od jednoho konce na trubky a kolena. Trasu nemění. */
export function splitPipeRoute(
  p: Project,
  x: { routeId: Id; fromNodeId: Id; profileId: Id; joint: 'socket' | 'spigot' },
  prices: PipePrices = () => null,
): PipeRouteSplit | null {
  const nodes = effectiveRouteNodes(p);
  const edges = remainingPipeEdges(p, x.routeId);
  const at = (n: Id) => edges.filter((e) => e.a === n || e.b === n);
  const chain: Id[] = [x.fromNodeId];
  const used: Id[] = [];
  let fork = false;
  for (;;) {
    const here = chain.at(-1)!;
    const next = at(here).filter((e) => !used.includes(e.id));
    if (!next.length) break;
    if (next.length > 1) {
      fork = true;
      if (chain.length === 1) return null;
      break;
    }
    used.push(next[0]!.id);
    chain.push(next[0]!.a === here ? next[0]!.b : next[0]!.a);
  }
  const start = nodes[x.fromNodeId];
  if (chain.length < 2 || !start || !p.pipework) return null;
  const pt = (n: Id): V3 => {
    const v = nodes[n]!;
    return [v.x, v.y, (p.floors[v.floorId]?.elevationMm ?? 0) + v.zMm];
  };
  const points = chain.map(pt);
  const way = (i: number): V3 => {
    const v = minus(points[i + 1]!, points[i]!);
    return scale(v, 1 / (Math.hypot(...v) || 1));
  };
  const d0 = way(0);
  const flat = Math.hypot(d0[0], d0[1]);
  const azimuthDeg = (Math.atan2(d0[1], d0[0]) * 180) / Math.PI;
  const run: PipeRouteSplit['run'] = {
    floorId: start.floorId,
    use: 'sewage',
    start: {
      ...{ x: start.x, y: start.y, zMm: start.zMm },
      azimuthDeg: flat < 1e-6 ? 0 : azimuthDeg,
      risePct: flat < 1e-6 ? null : (d0[2] / flat) * 100,
      vertical: flat < 1e-6 ? (d0[2] > 0 ? 'up' : 'down') : null,
    },
    from: x.joint === 'socket' ? 'outlet' : 'inlet',
    startEnd: { joint: x.joint, profileId: x.profileId },
    startTarget: { kind: 'node', id: x.fromNodeId },
    replaces: [],
  };
  // Bod nákresu je průsečík os kolena. Pro další řez je rozhodující skutečné čelo.
  const matches = pipeAssemblies(p).flatMap((a) => {
    if (
      a.run.locked ||
      a.run.use !== run.use ||
      a.run.floorId !== run.floorId ||
      a.run.from !== run.from ||
      !a.run.replaces.some((id) => {
        const edge = p.routeEdges[id];
        return edge?.routeId === x.routeId && (edge.a === x.fromNodeId || edge.b === x.fromNodeId);
      })
    )
      return [];
    return a.ends.flatMap((on) => {
      const part = a.parts.find((v) => v.part.id === on.partId)!;
      const end = part.ends[on.end]!;
      if (
        part.part.locked ||
        end.mark ||
        part.product.family !== 'elbow' ||
        end.spec.profileId !== x.profileId ||
        end.spec.joint !== x.joint ||
        dot(end.dir, d0) < 1 - 1e-9
      )
        return [];
      const local = pipeLocalEnds(part.product, part.part);
      if (local.gaps.length) return [];
      const reach = Math.hypot(...local.ends[on.end]!.at);
      if (Math.hypot(...minus(minus(end.at, scale(end.dir, reach)), points[0]!)) > PIPE_FIT_MM)
        return [];
      const tip = pipeMateAt(a, on, p.floors[start.floorId]!.elevationMm);
      return tip ? [{ runId: a.run.id, on, tip }] : [];
    });
  });
  const match = matches.length === 1 ? matches[0] : null;
  const kit = kitFor(p, { ...run, id: '' as Id } as unknown as PipeRun, prices);
  let mate: PipeMate = match?.tip ?? {
    ...pipeStartFrame(run),
    at: points[0]!,
    spec: { ...run.startEnd!, depthMm: null },
    laid: false,
  };
  const bits: (Straight | PipePartInput)[] = [];
  let reached = 0;
  let stop: PipeRouteSplit['stop'] = null;
  for (let i = 1; i < points.length && !stop; i++) {
    const node = chain[i]!;
    const lastPoint = i === points.length - 1;
    if (lastPoint) {
      const found = line(kit, mate, dot(minus(points[i]!, mate.at), mate.dir), 'joints');
      if (found) {
        reached = i;
        bits.push(found);
        mate = walk(kit, mate, found.parts);
      } else
        stop = {
          reason: optionsFor(kit, mate.spec!, 'joints').options.length ? 'cut' : 'noPipe',
          nodeId: node,
        };
      if (fork) stop ??= { reason: 'branch', nodeId: node };
      break;
    }
    const next = way(i);
    const cos = Math.max(-1, Math.min(1, dot(way(i - 1), next)));
    const bend = (Math.acos(cos) * 180) / Math.PI;
    if (bend < 0.05) continue;
    const spec = mate.spec!;
    const elbow = kit.work.products
      .filter(
        (v) =>
          v.family === 'elbow' &&
          kit.allowed(v) &&
          !pipeLocalEnds(v).gaps.length &&
          pipeOwnEnd(v, spec, run.from) !== null &&
          pipePartEnds(v, null).every((e) => e.profileId === spec.profileId),
      )
      .sort((a, b) => Math.abs(a.dims.angleDeg! - bend) - Math.abs(b.dims.angleDeg! - bend))[0];
    if (!elbow || Math.abs(elbow.dims.angleDeg! - bend) > ANGLE_TOLERANCE) {
      stop = { reason: 'angle', nodeId: node, angleDeg: bend };
      break;
    }
    const own = pipeOwnEnd(elbow, spec, run.from)!;
    // střed kolena má padnout na lom trasy
    const reach = Math.hypot(...pipeLocalEnds(elbow).ends[own]!.at);
    const probe = placePipe(
      elbow,
      { own, rollDeg: 0, trimMm: 0, plainMm: null },
      mate,
      kit.profiles,
    );
    const vertex = dot(minus(probe.ends[own]!.at, mate.at), mate.dir) + reach;
    const need = dot(minus(points[i]!, mate.at), mate.dir) - vertex;
    const found = line(kit, mate, need, 'joints');
    if (!found) {
      stop = { reason: need < 0 ? 'short' : 'cut', nodeId: node };
      break;
    }
    bits.push(found);
    mate = walk(kit, mate, found.parts);
    const side = minus(next, scale(mate.dir, dot(next, mate.dir)));
    const dirAt = (rollDeg: number) => walk(kit, mate, [{ productId: elbow.id, own, rollDeg }]).dir;
    const rollDeg = (Math.atan2(dot(dirAt(90), side), dot(dirAt(0), side)) * 180) / Math.PI;
    const piece = { productId: elbow.id, own, rollDeg };
    reached = i;
    bits.push(piece);
    mate = walk(kit, mate, [piece]);
  }
  // Průchod grafem zná celou větev předem. Nahrazovat lze jen úseky po poslední sestavený lom.
  run.replaces = used.slice(0, reached);
  const estimatedEdgeIds = edges.map((e) => e.id).filter((id) => !run.replaces.includes(id));
  const plan = join('joints', kit, bits);
  return {
    ...{
      run,
      parts: plan.parts,
      stop,
      estimatedEdgeIds,
      boughtMm: plan.boughtMm,
      restMm: plan.restMm,
      wasteMm: plan.wasteMm,
    },
    extension:
      match && reached ? { runId: match.runId, on: match.on, replaceEdges: run.replaces } : null,
    gap: gapTo(mate.at, mate.dir, points.at(-1)!),
    ...{ joints: plan.joints, cuts: plan.cuts, priceCzk: plan.priceCzk },
  };
}
