/**
 * Vedení vodičů rozvaděče „do stromečku“: vodiče běží ve společném svazku (kanál nad řadou
 * přístrojů, svislý svazek u boku skříně) a ke svorkám z něj odbočují kolmo. Pořadí vodičů ve
 * svazku se volí tak, aby se odbočky co nejméně křížily. Čistý výpočet bez souřadnic Y: kanál
 * `c` leží nad řadou `c`, poslední kanál pod poslední řadou; výšky si volí kreslení podle
 * počtu stop.
 */

/** Svorka vodiče: kanál, do kterého ústí, a strana, ze které přichází. */
export interface TreePin {
  channel: number;
  /** `top` = svorka je nad kanálem (řadové svorky, spodek přístroje), `bottom` = pod ním. */
  side: 'top' | 'bottom';
  x: number;
}

/** Vodič nebo rozvětvený vodič jednoho potenciálu (kmen s odbočkami). */
export interface TreeNet {
  id: string;
  pins: TreePin[];
  /** Bok skříně, kterým vodič přechází mezi řadami. */
  gutter: 'left' | 'right';
}

export interface TreeRoute {
  /** Stopa vodorovného úseku v kanálu (0 = nejvýš); kanály, kterými jen prochází, chybí. */
  lanes: Record<number, number>;
  /** Stopa svislého svazku u boku (0 = nejblíž přístrojům); null = vodič zůstává v kanálu. */
  track: number | null;
}

export interface TreePlan {
  routes: Record<string, TreeRoute>;
  /** Počet stop v jednotlivých kanálech. */
  channelLanes: number[];
  tracks: { left: number; right: number };
}

export interface TreeBounds {
  /** Vnitřní stopa svazku u levého a pravého boku; další stopy jdou ven po `step`. */
  left: number;
  right: number;
  step: number;
  channels: number;
}

/** Úsek vodiče v jednom kanálu: odbočky nahoru a dolů a vodorovný rozsah. */
interface Run {
  id: string;
  tops: number[];
  bottoms: number[];
  min: number;
  max: number;
}

const EPS = 0.01;
const inside = (x: number, r: Run) => x > r.min + EPS && x < r.max - EPS;
/** Křížení dvou úseků, když `a` vede nad `b`: odbočky `a` dolů a `b` nahoru protnou druhý kmen. */
const crossAbove = (a: Run, b: Run) =>
  a.bottoms.filter((x) => inside(x, b)).length + b.tops.filter((x) => inside(x, a)).length;
/** Odbočky dvou vodičů ve stejném místě by se při tomto pořadí kryly. */
const coverAbove = (a: Run, b: Run) =>
  a.bottoms.filter((x) => b.tops.some((y) => Math.abs(x - y) < EPS)).length;

const channelRange = (n: TreeNet): [number, number] => {
  const cs = n.pins.map((p) => p.channel);
  return [Math.min(...cs), Math.max(...cs)];
};
export const treeTrackX = (b: TreeBounds, side: 'left' | 'right', track: number) =>
  side === 'left' ? b.left - track * b.step : b.right + track * b.step;

/** Úsek vodiče v kanálu; `gx` = poloha jeho svislého svazku (jen u vodiče mezi kanály). */
function runIn(n: TreeNet, channel: number, gx: number | null): Run | null {
  const [from, to] = channelRange(n);
  if (channel < from || channel > to) return null;
  const at = n.pins.filter((p) => p.channel === channel);
  const tops = at.filter((p) => p.side === 'top').map((p) => p.x);
  const bottoms = at.filter((p) => p.side === 'bottom').map((p) => p.x);
  if (gx !== null) {
    if (channel > from) tops.push(gx);
    if (channel < to) bottoms.push(gx);
  }
  const xs = [...tops, ...bottoms];
  return { id: n.id, tops, bottoms, min: Math.min(...xs), max: Math.max(...xs) };
}

/**
 * Pořadí s co nejmenším součtem cen dvojic: prvky se přesouvají na nejlepší místo, dokud to
 * pomáhá. `cost(a, b)` je cena pořadí `a` před `b`. Deterministické pro stejný vstup.
 */
function bestOrder<T>(items: T[], cost: (a: T, b: T) => number): T[] {
  const n = items.length;
  const m = items.map((a) => items.map((b) => (a === b ? 0 : cost(a, b))));
  const order = items.map((_, i) => i);
  for (let pass = 0; pass < 12; pass++) {
    let improved = false;
    for (let i = 0; i < n; i++) {
      const from = order.indexOf(i);
      const rest = order.filter((k) => k !== i);
      // cena vložení na začátek, dál se mění jen o přeskočený prvek
      let c = rest.reduce((s, k) => s + m[i]![k]!, 0);
      let best = c;
      let bestAt = 0;
      let current = from === 0 ? c : Infinity;
      rest.forEach((k, j) => {
        c += m[k]![i]! - m[i]![k]!;
        if (j + 1 === from) current = c;
        if (c < best) {
          best = c;
          bestAt = j + 1;
        }
      });
      if (best < current) {
        rest.splice(bestAt, 0, i);
        order.splice(0, n, ...rest);
        improved = true;
      }
    }
    if (!improved) break;
  }
  return order.map((i) => items[i]!);
}

/** Stopy v daném pořadí; úseky, které se nepřekrývají, sdílejí stopu. */
function pack<T>(ordered: T[], overlap: (a: T, b: T) => boolean): number[] {
  const out: number[] = [];
  ordered.forEach((a, i) => {
    let lane = 0;
    for (let j = 0; j < i; j++) if (overlap(ordered[j]!, a)) lane = Math.max(lane, out[j]! + 1);
    out.push(lane);
  });
  return out;
}

const GAP = 2;
const touch = (a: Run, b: Run) => a.min < b.max + GAP && b.min < a.max + GAP;

/** Naplánuje trasy: pořadí ve svislých svazcích, pak stopy v jednotlivých kanálech. */
export function planTree(nets: TreeNet[], bounds: TreeBounds): TreePlan {
  const used = nets.filter((n) => n.pins.length > 0);
  const crossing = used.filter((n) => {
    const [a, b] = channelRange(n);
    return a !== b;
  });
  const track = new Map<string, number>();
  const tracks = { left: 0, right: 0 };
  for (const side of ['left', 'right'] as const) {
    const group = crossing.filter((n) => n.gutter === side);
    const x = [treeTrackX(bounds, side, 0), treeTrackX(bounds, side, 1)] as const;
    // cena „a blíž přístrojům než b“: nejmenší křížení ve společných kanálech
    const cost = (a: TreeNet, b: TreeNet) => {
      let sum = 0;
      for (let c = 0; c < bounds.channels; c++) {
        const ra = runIn(a, c, x[0]);
        const rb = runIn(b, c, x[1]);
        if (ra && rb) sum += Math.min(crossAbove(ra, rb), crossAbove(rb, ra));
      }
      return sum;
    };
    const ordered = bestOrder(group, cost);
    const overlap = (a: TreeNet, b: TreeNet) => {
      const [a0, a1] = channelRange(a);
      const [b0, b1] = channelRange(b);
      return a0 <= b1 && b0 <= a1;
    };
    pack(ordered, overlap).forEach((t, i) => {
      track.set(ordered[i]!.id, t);
      tracks[side] = Math.max(tracks[side], t + 1);
    });
  }

  const routes: Record<string, TreeRoute> = {};
  for (const n of used) routes[n.id] = { lanes: {}, track: track.get(n.id) ?? null };
  const channelLanes: number[] = [];
  for (let c = 0; c < bounds.channels; c++) {
    const runs = used
      .map((n) => {
        const t = track.get(n.id);
        return runIn(n, c, t === undefined ? null : treeTrackX(bounds, n.gutter, t));
      })
      // jen procházející svislý svazek stopu nepotřebuje
      .filter((r): r is Run => r !== null && r.max - r.min > EPS);
    const ordered = bestOrder(runs, (a, b) => crossAbove(a, b) + 3 * coverAbove(a, b));
    const lanes = pack(ordered, touch);
    lanes.forEach((l, i) => (routes[ordered[i]!.id]!.lanes[c] = l));
    channelLanes.push(Math.max(0, ...lanes.map((l) => l + 1)));
  }
  return { routes, channelLanes, tracks };
}

/** Počet křížení v naplánovaných trasách (kontrola kvality a testy). */
export function treeCrossings(nets: TreeNet[], plan: TreePlan, bounds: TreeBounds): number {
  let sum = 0;
  for (let c = 0; c < bounds.channels; c++) {
    const runs = nets.flatMap((n) => {
      const r = plan.routes[n.id];
      if (!r) return [];
      const run = runIn(n, c, r.track === null ? null : treeTrackX(bounds, n.gutter, r.track));
      return run ? [{ run, lane: r.lanes[c] }] : [];
    });
    for (let i = 0; i < runs.length; i++)
      for (let j = i + 1; j < runs.length; j++) {
        const a = runs[i]!;
        const b = runs[j]!;
        // přímý svislý vodič protne kmen, pod nímž i nad nímž vede
        if (a.lane === undefined && b.lane === undefined) continue;
        if (a.lane === undefined) sum += inside(a.run.min, b.run) ? 1 : 0;
        else if (b.lane === undefined) sum += inside(b.run.min, a.run) ? 1 : 0;
        else if (a.lane !== b.lane)
          sum += a.lane < b.lane ? crossAbove(a.run, b.run) : crossAbove(b.run, a.run);
      }
  }
  return sum;
}

/** Lomená čára vodiče mezi dvěma jeho svorkami (přes kmen a případně svislý svazek). */
export function treePath(
  from: TreePin,
  to: TreePin,
  route: TreeRoute,
  trackX: number | null,
  /** Y stopy v kanálu. */
  laneY: (channel: number, lane: number) => number,
): { x: number; y: number }[] {
  const at = (p: TreePin) => {
    const lane = route.lanes[p.channel];
    return lane === undefined ? null : laneY(p.channel, lane);
  };
  const out: { x: number; y: number }[] = [];
  const ya = at(from);
  const yb = at(to);
  if (ya !== null) out.push({ x: from.x, y: ya });
  if (from.channel !== to.channel && trackX !== null) {
    if (ya !== null) out.push({ x: trackX, y: ya });
    if (yb !== null) out.push({ x: trackX, y: yb });
  }
  if (yb !== null) out.push({ x: to.x, y: yb });
  return out;
}

/** Místa, kde z kmene vodiče něco odbočuje (konce kmene odbočky nejsou). */
export function treeJunctions(
  net: TreeNet,
  route: TreeRoute,
  trackX: number | null,
): { channel: number; x: number }[] {
  const out: { channel: number; x: number }[] = [];
  for (const c of Object.keys(route.lanes).map(Number)) {
    const run = runIn(net, c, trackX);
    if (!run) continue;
    for (const x of new Set([...run.tops, ...run.bottoms]))
      if (inside(x, run)) out.push({ channel: c, x });
  }
  return out;
}
