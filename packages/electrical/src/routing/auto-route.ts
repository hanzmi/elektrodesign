import { reviewRoute } from './review';
import {
  AUTO_ROUTE_LAYINGS,
  type AutoRouteLaying,
  type AutoRouteMode,
  type AutoRouteSettings,
  type Command,
  type ConnectionTarget,
  DEFAULT_AUTO_ROUTE,
  type Id,
  type IdGenerator,
  type Project,
  type RouteEdge,
  type RouteLaying,
  canAutomationModify,
  conduitZ,
  connectionOfDevice,
  effectiveRouteNodes,
  execute,
  isAssemblyBridge,
} from '@ed/core';
import {
  type ApplyRouteNetPayload,
  type CorridorTerminal,
  type Vec2,
  applies,
  applyRouteNet,
  corridorNet,
  dirOf,
  distance,
  floorWallCrossings,
  frameFeed,
  hitsZone,
  normalize,
  projectOnSegment,
  interiorFeed,
  resolveDevice,
  segmentIntersection,
  sub,
} from '@ed/geometry';
import { type CablingWarningCode, lvPorts, proposeCabling } from '@ed/lowvoltage';
import { ruleParam } from '@ed/rules';
import { connectDevice } from '../connection-commands';
import {
  type Terminal,
  circuitDevices,
  circuitKey,
  panelFeeder,
  isContact,
  isExtraLowVoltage,
  isPowered,
  terminalLabel,
  traceToPanel,
} from '../connections';
import { assemblyGroups } from '../assembly-bridges';
import {
  type ProposalChange,
  type ProposalWarningCode,
  circuitKindOf,
  deviceInfos,
  proposeWiring,
  isKnxDevice,
} from '../proposal';
import { proposeProtection } from '../protection-proposal';
import { twoOptOpenPath } from '../two-opt';
import {
  type RoutedCable,
  type RoutingOptions,
  isLowVoltageCable,
  plannedEdges,
  routeAll,
  routeAllows,
  routePlanes,
  separationEdges,
} from './route';
import { cableSpecs, endpointKey, cablesByEndpoint, rackKey } from './specs';

/**
 * Automatický návrh kabelových tras napájených prvků, KNX a datových zásuvek v podlaze nebo ve stropě. Čistá a deterministická
 * funkce: z projektu spočítá příkazy pro automatiku a náhled. Elektrická topologie (připojení
 * prvků) je oddělená od geometrie (uzly a úseky tras); vedení a délky kabelů po hotové síti počítá
 * stávající `routeAll`, soupis a tabulka kabelů proto fungují beze změny.
 *
 * Trasa je společný koridor, ne kabel: kabely všech obvodů se stahují do co nejmenšího počtu
 * koridorů a krátké kolmé odbočky k prvkům se jako trasa neukládají (kabel se napojí sám).
 *
 * Pevná omezení (stěny, zakázané oblasti, ruční a zamčené úseky) řeší už sama síť; váhy režimů
 * jen vybírají mezi přípustnými cestami.
 */

export interface AutoRouteOptions extends RoutingOptions {
  routesOnly?: boolean | undefined;
  progress?: (phase: 'graph' | 'paths' | 'optimize' | 'verify' | 'compare') => void;
  ids: IdGenerator;
  /** Jednorázová volba konkrétního ručně zapojeného obvodu. */
  manualSocketCircuit?: string | undefined;
}

export type AutoRouteWarningCode =
  | 'bendRadius'
  /** Upozornění návrhu zapojení, když prvky teprve připojuje. */
  | ProposalWarningCode
  /** Upozornění návrhu kabeláže do racku. */
  | CablingWarningCode
  /** Datové a televizní porty bez propojení do racku nemají kabel. */
  | 'portsUnlinked'
  /** Slaboproud vede společnou trasou s jinými kabely a trasa nemá zadané oddělení. */
  | 'separationMissing'
  /** Zásuvky bez dokončeného připojení k rozvaděči (obvod není znám). */
  | 'unconnected'
  /** Mezi místy nevede přípustná cesta. */
  | 'noPath'
  /** Prvek a druhý konec kabelu jsou na různých podlažích a chybí průchozí stoupačka. */
  | 'noRiser'
  /** Skladba podlahy není zadaná: nejde posoudit místo pod podlahovým vytápěním ani ve dveřích. */
  | 'floorBuildUpUnknown'
  /** Rozvaděč má přívod stropem, zásuvkové obvody k němu přesto vedou podlahou. */
  | 'panelCeilingEntry'
  /** Ručně nakreslené kabely vedou dál mimo koridory. */
  | 'drawnCables'
  /** Kabely, o jejichž vedení rozhodl uživatel, návrh nemění. */
  | 'userCables'
  /** Ruční nebo zamčená připojení zásuvek návrh nepřepojuje. */
  | 'topologyLocked'
  /** Přívod rozvaděče nemá zadaný jistič, návrh ho nevede. */
  | 'feederNoBreaker'
  /** Návrh vede skrz stěny mimo dveře: prostupy musí někdo posoudit. */
  | 'wallPenetrations'
  /** Společný koridor byl nutný, i když ho uživatel nechce. */
  | 'sharedUnavoidable';

export interface AutoRouteWarning {
  code: AutoRouteWarningCode;
  params: Record<string, string | number>;
  /** Prvky, kterých se upozornění týká; ve výkresu ukážou místo konfliktu. */
  deviceIds?: Id[];
}

/** Co uzavírá cestu na jednom podlaží. */
export type NoPathReason = 'zone' | 'wall' | 'zoneOrWall' | 'other';

export interface AutoRoutePlan {
  commands: Command[];
  preview: Project;
  warnings: AutoRouteWarning[];
  /**
   * Prvky s ručně nakresleným (volným) kabelem, který návrh sám nemění. Do koridorů ho vrátí jen
   * uživatel (`setCableFree(false)`).
   */
  drawnCables: Id[];
  /** Kolik nových úseků návrh přidá a kolik dřívějších automatických nahradí. */
  added: number;
  removed: number;
  /** Ruční a zamčené úseky v podlaze a ve stropě, které zůstaly beze změny. */
  kept: number;
  /** Kolik nezapojených zásuvek návrh připojil a jaké přístroje kvůli tomu do rozvaděče přidal. */
  connected: number;
  addedDevices: string[];
  /** Doplněné jističe, chrániče a přepěťová ochrana. */
  protection: ProposalChange[];
  /** Kolik zásuvek návrh přepojil podle zvolené topologie. */
  rewired: number;
  manualCommands: Command[];
  manualOrder: { circuit: string; before: Id[]; after: Id[] }[];
}

/** Váhy režimů (heuristika v mm ekvivalentní délky, ne hodnoty z norem). */
export interface ModeWeights {
  /** Násobek délky mimo odstup od stěny: volně místností / blíž ke stěně. */
  open: number;
  close: number;
  bend: number;
  /** Křížení kabelu jiného obvodu nebo jiné trasy. */
  cross: number;
  /**
   * Prostup stěnou mezi místnostmi (nebo po ručně nakreslené trase). Vstup zezadu do rozvaděče
   * a průvrt mezi prvky zády k sobě stojí jen svou délku.
   */
  penetration: number;
  /** Vstup zezadu k jinému prvku než rozvaděči. */
  behind: number;
  /** Násobek ceny koridoru, kudy už vede jiný kabel: čím menší, tím méně koridorů. */
  reuse: number;
  /** Kolik mm koridoru se vyplatí ušetřit za mm delšího kabelu (pročištění koridorů). */
  cable: number;
}
export const MODE_WEIGHTS: Record<AutoRouteMode, ModeWeights> = {
  minPenetrations: {
    open: 1.2,
    close: 1.1,
    bend: 200,
    cross: 500,
    penetration: 50000,
    behind: 10000,
    reuse: 0.8,
    cable: 0.8,
  },
  reuse: {
    open: 1.4,
    close: 1.3,
    bend: 200,
    cross: 500,
    penetration: 2500,
    behind: 500,
    reuse: 0.08,
    cable: 0.05,
  },
  maintenance: {
    open: 3,
    close: 1.5,
    bend: 1500,
    cross: 1800,
    penetration: 3000,
    behind: 500,
    reuse: 0.45,
    cable: 0.3,
  },
  installation: {
    open: 1.2,
    close: 1.1,
    bend: 700,
    cross: 1000,
    penetration: 5000,
    behind: 1000,
    reuse: 0.25,
    cable: 0.35,
  },
  shortest: {
    open: 1,
    close: 1.2,
    bend: 50,
    cross: 100,
    penetration: 500,
    behind: 100,
    reuse: 0.7,
    cable: 1,
  },
  minCrossings: {
    open: 2,
    close: 1.5,
    bend: 300,
    cross: 6000,
    penetration: 3000,
    behind: 1000,
    reuse: 0.3,
    cable: 0.2,
  },
  balanced: {
    open: 1.8,
    close: 1.5,
    bend: 300,
    cross: 1000,
    penetration: 2000,
    behind: 500,
    reuse: 0.3,
    cable: 0.2,
  },
};
/** Násobek délky společného koridoru, když ho uživatel nechce. */
const NOT_SHARED = 6;
const ROUNDS = 4;
const PRUNE_SWEEPS = 4;
/** Násobek délky už nakreslených tras: při shodě má přednost trasa uživatele před novou. */
const DRAWN = 0.95;
/** Kolmá odbočka k prvku delší než odstup od stěny o víc než tolik mm je už koridor. */
const SPUR_EXTRA_MM = 1000;
/** Cena jednoho koridoru navíc, mm: méně delších koridorů je přehlednější než mnoho kousků. */
const CORRIDOR_MM = 800;

export const autoRouteSettings = (p: Pick<Project, 'autoRoute'>): AutoRouteSettings => ({
  ...DEFAULT_AUTO_ROUTE,
  ...p.autoRoute,
});

/** Zásuvka 230 V (ne třífázová ani datová). */
export const isSocket230 = (p: Project, opts: Pick<RoutingOptions, 'itemOf'>, id: Id): boolean =>
  opts.itemOf(p.devices[id]?.catalogCode ?? '')?.category === 'socket';

/** Prvky, kterým návrh vede kabel: vše se silovým přívodem a LED na malé napětí. */
export const isAutoRouted = (p: Project, opts: Pick<RoutingOptions, 'itemOf'>, id: Id): boolean => {
  const item = opts.itemOf(p.devices[id]?.catalogCode ?? '');
  return isPowered(item) || isExtraLowVoltage(item);
};

/** Prvek s datovým nebo televizním portem; kabel mu návrh vede do racku. */
export const isRackRouted = (p: Project, opts: Pick<RoutingOptions, 'itemOf'>, id: Id): boolean => {
  const n = lvPorts(opts.itemOf(p.devices[id]?.catalogCode ?? ''));
  return n.data + n.coax > 0;
};

/** Prvky, kterým chybí propojení některého portu do racku, a kolik portů to je. */
function openPorts(p: Project, opts: Pick<RoutingOptions, 'itemOf'>) {
  const linked = new Set(Object.values(p.portLinks).map(endpointKey));
  const deviceIds: Id[] = [];
  let count = 0;
  for (const d of Object.values(p.devices)) {
    const n = lvPorts(opts.itemOf(d.catalogCode));
    let own = 0;
    for (const kind of ['data', 'coax'] as const)
      for (let port = 0; port < n[kind]; port++)
        if (!linked.has(endpointKey({ deviceId: d.id, kind, port }))) own += 1;
    if (own) deviceIds.push(d.id);
    count += own;
  }
  return { deviceIds, count };
}

/** Klíč a název skupiny kabelů, které vedou do racku. */
export const rackCircuit = (rack: Project['racks'][Id]) => ({
  key: rackKey(rack.id),
  label: rack.label || 'Rack',
});
const isLowCircuit = (circuit: string) => circuit.startsWith(rackKey('' as Id));

const byLabel = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });

export interface RoutedCircuit {
  /** Klíč vývodu (`circuitKey`). */
  key: string;
  label: string;
  terminal: Terminal;
  /** Napájené prvky a okenní kontakty obvodu. */
  outlets: Id[];
  /** Tytéž prvky a prvky mezi nimi a rozvaděčem – jejich kabely se trasují. */
  devices: Set<Id>;
}

/**
 * Vývody, na kterých je aspoň jeden napájený prvek, okenní kontakt nebo podružný rozvaděč, v pořadí
 * označení.
 */
export function routedCircuits(
  p: Project,
  opts: Pick<RoutingOptions, 'itemOf'>,
): { circuits: RoutedCircuit[]; unconnected: Id[] } {
  const by = new Map<string, RoutedCircuit>();
  const unconnected: Id[] = [];
  const add = (terminal: Terminal, id: Id, path: readonly Id[]) => {
    const key = circuitKey(terminal);
    const c = by.get(key) ?? {
      key,
      label: terminalLabel(p, terminal),
      terminal,
      outlets: [],
      devices: new Set<Id>(),
    };
    c.outlets.push(id);
    for (const d of path) c.devices.add(d);
    by.set(key, c);
  };
  for (const id of (Object.keys(p.devices) as Id[]).sort()) {
    const powered = isAutoRouted(p, opts, id);
    // okenní kontakty návrh nezapojuje, jen vede kabel těch zapojených
    if (!powered && !isContact(opts.itemOf(p.devices[id]!.catalogCode))) continue;
    const { path, terminal } = traceToPanel(p, id);
    if (!terminal) {
      if (powered) unconnected.push(id);
      continue;
    }
    add(terminal, id, path);
  }
  for (const x of Object.values(p.panels)) {
    const terminal = panelFeeder(p, x.deviceId)?.terminal;
    if (terminal && p.devices[x.deviceId]) add(terminal, x.deviceId, [x.deviceId]);
  }
  return {
    circuits: [...by.entries()]
      .sort(([ka, a], [kb, b]) => byLabel(a.label, b.label) || ka.localeCompare(kb))
      .map(([, c]) => c),
    unconnected,
  };
}

/** Prvek rozvaděče, ze kterého obvod vychází. */
const panelDeviceOf = (p: Project, t: Terminal): Id | undefined => {
  const id = p.panels[p.panelDevices[t.panelDeviceId]?.panelId ?? ('' as Id)]?.deviceId;
  return id && p.devices[id] ? id : undefined;
};

/**
 * Úseky dřívějšího návrhu, které smí nový návrh nahradit: uživatel na ně nesáhl a neopírá se
 * o ně jeho rozhodnutí o kabelu (zamčená cesta, zvolená trasa).
 */
export function replaceableEdges(p: Project): Set<Id> {
  const pinned = new Set<Id>(Object.values(p.cables).flatMap((c) => c.frozen?.edgeIds ?? []));
  const via = new Set<Id>(Object.values(p.cables).flatMap((c) => c.viaRoutes));
  return new Set(
    [...plannedEdges(p)].filter((id) => {
      const { routeId } = p.routeEdges[id]!;
      const route = p.routes[routeId];
      return !!route && canAutomationModify(route) && !pinned.has(id) && !via.has(routeId);
    }),
  );
}

// ---------------------------------------------------------------- graf

interface GNode {
  floorId: Id;
  x: number;
  y: number;
  /** Existující uzel trasy. */
  existing: Id | null;
}
interface Arc {
  a: number;
  b: number;
  /** Třída směru (0 = svislý úsek); ohyb je změna třídy. */
  dir: number;
  len: number;
  /** Cena bez vlivu ostatních kabelů. */
  base: number;
  /** `net` = nový úsek v podlaze nebo stropě, `vertical` = napojení na výšku uzlu, `drawn` = existující,
   * `stub` = kolmé napojení prvku přímo na existující úsek (do modelu se nepíše). */
  kind: 'net' | 'vertical' | 'drawn' | 'stub';
  /** Vstup k prvku zezadu (skrz stěnu, na které je) nebo průvrt mezi prvky zády k sobě. */
  behind: boolean;
  /** Nový prostup stěnou (kromě vstupu zezadu do rozvaděče). */
  wall?: true;
  /** Přímé spojení prvků přes stěnu, ne koridor. */
  direct?: true;
  /** Úsek opouští místnost (stěnou nebo dveřmi). */
  leaves?: true;
  /** Nakreslená trasa jen pro slaboproud (`low`), nebo jen pro ostatní kabely. */
  only?: 'low' | 'other';
}
interface Net {
  weights: ModeWeights;
  nodes: GNode[];
  arcs: Arc[];
  adj: number[][];
  dirs: number;
  device: Map<Id, number>;
  /** Uzly nástěnných prvků: jiný kabel jimi neprojde (svítidlem na stropě ano). */
  ends: Set<number>;
}

class Heap {
  private readonly a: { s: number; cost: number }[] = [];
  get size() {
    return this.a.length;
  }
  private less(i: number, j: number) {
    const x = this.a[i]!;
    const y = this.a[j]!;
    return x.cost < y.cost || (x.cost === y.cost && x.s < y.s);
  }
  private swap(i: number, j: number) {
    [this.a[i], this.a[j]] = [this.a[j]!, this.a[i]!];
  }
  push(s: number, cost: number) {
    this.a.push({ s, cost });
    let i = this.a.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (!this.less(i, j)) break;
      this.swap(i, j);
      i = j;
    }
  }
  pop() {
    const top = this.a[0]!;
    const last = this.a.pop()!;
    if (!this.a.length) return top;
    this.a[0] = last;
    for (let i = 0; ;) {
      let m = i;
      for (const c of [2 * i + 1, 2 * i + 2]) if (c < this.a.length && this.less(c, m)) m = c;
      if (m === i) return top;
      this.swap(i, m);
      i = m;
    }
  }
}

function buildNet(
  p: Project,
  set: AutoRouteSettings,
  laying: AutoRouteLaying,
  devices: ReadonlySet<Id>,
  replaced: ReadonlySet<Id>,
): Net {
  const w = { ...MODE_WEIGHTS[set.mode] };
  for (const key of Object.keys(w) as (keyof ModeWeights)[]) {
    const v = p.routingWeights['auto.' + set.mode + '.' + key];
    if (v !== undefined && v >= 0 && Number.isFinite(v)) w[key] = v;
  }
  const eff = effectiveRouteNodes(p);
  const panels = new Set(
    [...Object.values(p.panels), ...Object.values(p.racks)].map((x) => x.deviceId),
  );
  const inZone = (e: RouteEdge) => {
    const a = eff[e.a]!;
    const b = eff[e.b]!;
    return Object.values(p.protectionZones).some(
      (z) =>
        applies(z, 'power') &&
        (z.floorId === a.floorId || z.floorId === b.floorId) &&
        hitsZone(z, a, b, a.floorId === b.floorId ? a.zMm : null, b.zMm),
    );
  };
  const rest = Object.values(p.routeEdges)
    .filter((e) => !replaced.has(e.id) && eff[e.a] && eff[e.b])
    .sort((x, y) => x.id.localeCompare(y.id));
  // nakreslené trasy v téže rovině a stoupačky = povolené koridory a prostupy uživatele
  const drawn = rest.filter(
    (e) =>
      (e.laying === laying || e.laying === 'riser') &&
      (routeAllows(p, e.routeId, 'power') || routeAllows(p, e.routeId, 'data')) &&
      !inZone(e),
  );
  const obstacles = rest.filter((e) => e.laying === laying);

  const floors = new Set<Id>();
  for (const id of devices) floors.add(p.devices[id]!.floorId);
  for (const e of drawn) for (const n of [e.a, e.b]) floors.add(eff[n]!.floorId);

  const nodes: GNode[] = [];
  const arcs: Arc[] = [];
  const device = new Map<Id, number>();
  const existing = new Map<Id, number>();
  const classes: Vec2[] = [];
  const dirClass = (u: Vec2): number => {
    const i = classes.findIndex((c) => Math.abs(c.x * u.y - c.y * u.x) < 0.02);
    if (i >= 0) return i + 1;
    classes.push(u);
    return classes.length;
  };
  for (const floorId of p.floorOrder.filter((f) => floors.has(f))) {
    const z = conduitZ(p.floors[floorId]!, laying);
    const terminals: CorridorTerminal[] = [];
    const here = [...devices].filter((id) => p.devices[id]!.floorId === floorId).sort();
    for (const id of here) {
      const physical = resolveDevice(p, p.devices[id]!)?.pose;
      if (!physical) continue;
      const pose = interiorFeed(p, physical);
      terminals.push({
        key: id,
        at: { x: pose.x, y: pose.y },
        facing: pose.wallId ? dirOf(pose.rotationDeg) : null,
        wallId: pose.wallId,
        fromBehind: set.allowWalls || panels.has(id),
      });
    }
    const drawnNodes = [...new Set(drawn.flatMap((e) => [e.a, e.b]))].filter(
      (n) => eff[n]!.floorId === floorId,
    );
    for (const n of drawnNodes) {
      const { x, y } = eff[n]!;
      terminals.push({ key: `n:${n}`, at: { x, y }, facing: null, wallId: null });
    }
    const net = corridorNet(p, floorId, terminals, {
      wallOffsetMm: set.wallOffsetMm,
      allowDoors: set.allowDoors,
      allowWalls: set.allowWalls,
      zMm: z,
    });
    const base = nodes.length;
    for (const n of net.nodes) nodes.push({ floorId, x: n.x, y: n.y, existing: null });
    for (const id of here) {
      const n = net.terminals.get(id);
      if (n !== undefined) device.set(id, base + n);
    }
    const others = obstacles.flatMap((e) => {
      const a = eff[e.a]!;
      const b = eff[e.b]!;
      return a.floorId === floorId && b.floorId === floorId ? [{ a, b }] : [];
    });
    const panelNodes = new Set(
      here.filter((id) => panels.has(id)).map((id) => net.terminals.get(id)),
    );
    for (const l of net.links) {
      const a = net.nodes[l.a]!;
      const b = net.nodes[l.b]!;
      const hits = others.filter((o) => {
        const h = segmentIntersection(a, b, o.a, o.b);
        // navázání na konec nakreslené trasy není křížení
        return h && distance(h.point, o.a) > 1 && distance(h.point, o.b) > 1;
      }).length;
      const own = l.behind && !panelNodes.has(l.a) && !panelNodes.has(l.b);
      const wall = l.through === 'cross' ? w.penetration : own ? w.behind : 0;
      const factor = l.place === 'open' ? w.open : l.place === 'close' ? w.close : 1;
      arcs.push({
        a: base + l.a,
        b: base + l.b,
        dir: dirClass(l.dir),
        len: l.lenMm,
        base: l.lenMm * factor + hits * w.cross + wall,
        kind: 'net',
        behind: l.behind ?? (l.through === 'direct' || l.through === 'along'),
        ...(l.through === 'direct' || l.through === 'along' ? { direct: true as const } : {}),
        ...(l.through || l.behind || l.place === 'door' ? { leaves: true as const } : {}),
        ...((l.through && l.through !== 'along') || own ? { wall: true as const } : {}),
      });
    }
    for (const n of drawnNodes) {
      const r = eff[n]!;
      const len = Math.abs(r.zMm - z);
      existing.set(n, nodes.length);
      nodes.push({ floorId, x: r.x, y: r.y, existing: n });
      arcs.push({
        a: base + net.terminals.get(`n:${n}`)!,
        b: nodes.length - 1,
        dir: 0,
        len,
        base: len,
        kind: 'vertical',
        behind: false,
      });
    }
  }
  const counters = new Map<Id, ReturnType<typeof floorWallCrossings>>();
  for (const e of drawn) {
    const a = eff[e.a]!;
    const b = eff[e.b]!;
    const abs = (n: typeof a) => p.floors[n.floorId]!.elevationMm + n.zMm;
    const len = distance(a, b) + Math.abs(abs(a) - abs(b));
    const only = !routeAllows(p, e.routeId, 'data')
      ? ({ only: 'other' } as const)
      : !routeAllows(p, e.routeId, 'power')
        ? ({ only: 'low' } as const)
        : {};
    let walls = 0;
    if (e.laying !== 'riser') {
      if (!counters.has(a.floorId)) counters.set(a.floorId, floorWallCrossings(p, a.floorId));
      walls = counters.get(a.floorId)!(a, b);
    }
    // prvky, které se na úsek napojí kolmo mimo jeho uzly
    const feet: { t: number; node: number }[] = [];
    const plane = conduitZ(p.floors[a.floorId]!, laying);
    if (e.laying === laying && Math.abs(a.zMm - plane) < 1 && Math.abs(b.zMm - plane) < 1)
      for (const from of new Set(device.values())) {
        const n = nodes[from]!;
        if (n.floorId !== a.floorId) continue;
        const pr = projectOnSegment(n, a, b);
        if (pr.t <= 0 || pr.t >= 1 || pr.distance < 1) continue;
        if (pr.distance > set.wallOffsetMm + SPUR_EXTRA_MM) continue;
        if (counters.get(a.floorId)!(n, pr.point)) continue;
        const node = nodes.length;
        nodes.push({ floorId: a.floorId, x: pr.point.x, y: pr.point.y, existing: null });
        feet.push({ t: pr.t, node });
        arcs.push({
          a: from,
          b: node,
          dir: dirClass(normalize(sub(pr.point, n))),
          len: pr.distance,
          base: pr.distance,
          kind: 'stub',
          behind: false,
          ...only,
        });
      }
    feet.sort((x, y) => x.t - y.t || x.node - y.node);
    const dir = distance(a, b) < 1 ? 0 : dirClass(normalize(sub(b, a)));
    const stops = [{ t: 0, node: existing.get(e.a)! }, ...feet, { t: 1, node: existing.get(e.b)! }];
    for (let i = 0; i + 1 < stops.length; i++) {
      const part = stops[i + 1]!.t - stops[i]!.t;
      arcs.push({
        a: stops[i]!.node,
        b: stops[i + 1]!.node,
        dir,
        len: len * part,
        base: (len * DRAWN + walls * w.penetration) * part,
        kind: 'drawn',
        behind: false,
        ...only,
      });
    }
  }
  const adj: number[][] = nodes.map(() => []);
  arcs.forEach((x, i) => {
    adj[x.a]!.push(i);
    adj[x.b]!.push(i);
  });
  const ends = new Set(
    [...device].flatMap(([id, n]) => (p.devices[id]!.mounting === 'wall' ? [n] : [])),
  );
  return { weights: w, nodes, arcs, adj, dirs: classes.length + 1, device, ends };
}

type Counts = Map<string, number>;

/** Kudy už vedou kabely jednotlivých obvodů. */
class Usage {
  private readonly arcs = new Map<number, Counts>();
  /** Rovné průjezdy uzlem: uzel → směr → obvody. */
  private readonly through = new Map<number, Map<number, Counts>>();

  private bump(m: Map<number, Counts>, k: number, circuit: string, by: number) {
    const c: Counts = m.get(k) ?? new Map<string, number>();
    const n = (c.get(circuit) ?? 0) + by;
    if (n > 0) c.set(circuit, n);
    else c.delete(circuit);
    m.set(k, c);
  }
  add(net: Net, path: readonly number[], start: number, circuit: string, by: 1 | -1) {
    let node = start;
    path.forEach((i, k) => {
      const x = net.arcs[i]!;
      this.bump(this.arcs, i, circuit, by);
      node = x.a === node ? x.b : x.a;
      const next = path[k + 1];
      if (next === undefined || x.dir === 0 || net.arcs[next]!.dir !== x.dir) return;
      const m = this.through.get(node) ?? new Map<number, Counts>();
      this.bump(m, x.dir, circuit, by);
      this.through.set(node, m);
    });
  }
  private hasOther = (m: Counts | undefined, circuit: string) =>
    m !== undefined && (m.size > 1 || (m.size === 1 && !m.has(circuit)));

  used = (arc: number) => (this.arcs.get(arc)?.size ?? 0) > 0;
  shared = (arc: number, circuit: string) => this.hasOther(this.arcs.get(arc), circuit);

  /** Průjezd uzlem rovně ve směru `dir` kříží jiný obvod. */
  crosses(node: number, dir: number, circuit: string) {
    for (const [d, m] of this.through.get(node) ?? [])
      if (d !== dir && this.hasOther(m, circuit)) return true;
    return false;
  }
}

/** Dijkstra přes stavy (uzel, směr příjezdu), aby šly penalizovat ohyby a křížení. */
function shortest(
  net: Net,
  from: number,
  targets: ReadonlySet<number>,
  set: AutoRouteSettings,
  usage: Usage | null,
  circuit: string,
  ban?: ReadonlySet<number>,
): Map<number, { cost: number; path: number[] }> {
  const w = net.weights;
  const barred = isLowCircuit(circuit) ? 'other' : 'low';
  const size = net.nodes.length * net.dirs;
  const dist = new Float64Array(size).fill(Infinity);
  const via = new Int32Array(size).fill(-1);
  const prev = new Int32Array(size).fill(-1);
  const heap = new Heap();
  const out = new Map<number, { cost: number; path: number[] }>();
  dist[from * net.dirs] = 0;
  heap.push(from * net.dirs, 0);
  while (heap.size && out.size < targets.size) {
    const { s, cost } = heap.pop();
    if (cost > dist[s]!) continue;
    const node = Math.floor(s / net.dirs);
    const inDir = s % net.dirs;
    if (targets.has(node) && !out.has(node)) {
      const path: number[] = [];
      for (let c = s; via[c]! >= 0; c = prev[c]!) path.push(via[c]!);
      out.set(node, { cost, path: path.reverse() });
    }
    if (node !== from && net.ends.has(node)) continue;
    for (const i of net.adj[node]!) {
      if (ban?.has(i)) continue;
      const x = net.arcs[i]!;
      if (x.only === barred) continue;
      const to = x.a === node ? x.b : x.a;
      const together =
        usage !== null &&
        set.sharedCorridors &&
        x.dir !== 0 &&
        (x.kind === 'drawn' || usage.used(i));
      let c = cost + x.base * (together ? w.reuse : 1);
      if (inDir !== 0 && x.dir !== 0) {
        if (inDir !== x.dir) c += w.bend * (together ? w.reuse : 1);
        else if (usage?.crosses(node, x.dir, circuit)) c += w.cross;
      }
      if (usage && !set.sharedCorridors && x.dir !== 0 && usage.shared(i, circuit))
        c += x.len * (NOT_SHARED - 1);
      const t = to * net.dirs + x.dir;
      if (c < dist[t]! - 1e-6) {
        dist[t] = c;
        via[t] = i;
        prev[t] = s;
        heap.push(t, c);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- topologie

/** Ruční větve se mění jen na výslovnou žádost a vždy uvnitř jedné větve vývodu. */
function manualBranches(p: Project, opts: Pick<RoutingOptions, 'itemOf'>, c: RoutedCircuit) {
  const members = circuitDevices(p, c.terminal);
  const roots: Id[] = [];
  const children = new Map<Id, Id[]>();
  for (const id of members) {
    const x = connectionOfDevice(p, id);
    if (!x || isAssemblyBridge(p, x)) continue;
    if (x.to.kind === 'panelDevice') roots.push(id);
    else children.set(x.to.deviceId, [...(children.get(x.to.deviceId) ?? []), id]);
  }
  const fixed = new Set(
    Object.values(p.cables)
      .filter(
        (k) =>
          (k.kind === 'power' || k.kind === 'signal') &&
          (k.locked || k.frozen || k.free || k.bends.length || k.viaRoutes.length),
      )
      .map((k) => k.deviceId),
  );
  const chains: Id[][] = [];
  for (const root of roots) {
    const chain: Id[] = [];
    let id: Id | undefined = root;
    while (id) {
      const d = p.devices[id]!;
      const frame =
        d.placement.kind === 'assembly' ? p.assemblies[d.placement.assemblyId] : undefined;
      const x = connectionOfDevice(p, id)!;
      const item = opts.itemOf(d.catalogCode);
      const next: Id[] = children.get(id) ?? [];
      if (
        next.length > 1 ||
        x.origin !== 'manual' ||
        x.locked ||
        x.traveller ||
        (x.to.kind === 'panelDevice' && x.to.more?.length) ||
        item?.category !== 'socket' ||
        circuitKindOf(item) !== 'socket' ||
        d.locked ||
        frame?.locked ||
        frame?.members.some((m) => p.devices[m]?.locked) ||
        fixed.has(id)
      )
        break;
      chain.push(id);
      id = next[0];
    }
    if (!id && chain.length > 1) chains.push(chain);
  }
  return chains;
}

export function manualSocketCircuits(p: Project, opts: Pick<RoutingOptions, 'itemOf'>) {
  const { circuits } = routedCircuits(p, opts);
  return circuits
    .filter(
      (c) =>
        circuits.filter((other) => other.label === c.label).length === 1 &&
        manualBranches(p, opts, c).length > 0,
    )
    .map((c) => c.label);
}

/** Přepojení zásuvek obvodů podle zvolené topologie; ruční a zamčená připojení zůstávají. */
function topologyCommands(
  p: Project,
  opts: AutoRouteOptions,
  set: AutoRouteSettings,
  net: Net,
  circuits: readonly RoutedCircuit[],
) {
  const commands: Command[] = [];
  const manualCommands: Command[] = [];
  const manualOrder: AutoRoutePlan['manualOrder'] = [];
  let locked = 0;
  if (set.topology === 'keep') return { commands, locked, manualCommands, manualOrder };
  for (const c of circuits) {
    const panel = panelDeviceOf(p, c.terminal);
    const start = panel ? net.device.get(panel) : undefined;
    if (start === undefined) continue;
    const chains =
      set.topology === 'chain' &&
      opts.manualSocketCircuit === c.label &&
      circuits.filter((other) => other.label === c.label).length === 1
        ? manualBranches(p, opts, c)
        : [];
    const manual = new Set(chains.flat());
    const list = circuitDevices(p, c.terminal).filter((id) => {
      const x = connectionOfDevice(p, id);
      if (!x || !isSocket230(p, opts, id) || isAssemblyBridge(p, x)) return false;
      // zásuvka napájená přes jiný prvek (spínač, vývod) na něm zůstává
      if (x.to.kind === 'device' && !isSocket230(p, opts, x.to.deviceId)) return false;
      if (manual.has(id)) return false;
      if (canAutomationModify(x) && !p.devices[id]?.locked) return true;
      locked += 1;
      return false;
    });
    const at = (id: Id) => net.device.get(frameFeed(p, id).id);
    const all = new Set([
      start,
      ...[...list, ...manual].map(at).filter((n): n is number => n !== undefined),
    ]);
    const table = new Map([...all].map((n) => [n, shortest(net, n, all, set, null, c.key)]));
    const gap = (a: Id | null, b: Id) =>
      table.get(a === null ? start : at(a)!)?.get(at(b)!)?.cost ?? Infinity;
    for (const before of chains) {
      if (!before.every((id) => at(id) !== undefined && Number.isFinite(gap(null, id)))) continue;
      const after = twoOptOpenPath([...before], gap);
      if (after.every((id, i) => id === before[i])) continue;
      const root = connectionOfDevice(p, before[0]!)!.to;
      manualOrder.push({ circuit: c.label, before, after });
      // Od rozvaděče k poslední zásuvce, aby nevznikla ani dočasná smyčka.
      after.forEach((id, i) => {
        if (after[i - 1] === before[before.indexOf(id) - 1]) return;
        manualCommands.push(
          connectDevice({
            deviceId: id,
            origin: 'manual',
            to: i === 0 ? root : { kind: 'device', deviceId: after[i - 1]! },
          }),
        );
      });
    }
    const open = list.filter((id) => at(id) !== undefined && Number.isFinite(gap(null, id))).sort();
    const order: Id[] = [];
    if (set.topology === 'star') order.push(...open);
    else {
      let cur: Id | null = null;
      while (open.length) {
        let best = 0;
        for (let i = 1; i < open.length; i++)
          if (gap(cur, open[i]!) < gap(cur, open[best]!) - 1e-6) best = i;
        const next: Id = open.splice(best, 1)[0]!;
        order.push(next);
        cur = next;
      }
      twoOptOpenPath(order, gap);
    }
    const root: ConnectionTarget = {
      kind: 'panelDevice',
      panelDeviceId: c.terminal.panelDeviceId,
      channel: c.terminal.channel,
    };
    order.forEach((id, i) => {
      const before = set.topology === 'chain' ? order[i - 1] : undefined;
      const was = connectionOfDevice(p, id)!.to;
      const same = before
        ? was.kind === 'device' && was.deviceId === before
        : was.kind === 'panelDevice';
      if (!same)
        commands.push(
          connectDevice({
            deviceId: id,
            to: before ? { kind: 'device', deviceId: before } : root,
          }),
        );
    });
  }
  return { commands, locked, manualCommands, manualOrder };
}

// ---------------------------------------------------------------- návrh

/**
 * Použité úseky bez krátkých kolmých odboček k prvkům: od prvku rovně k prvnímu ohybu nebo
 * rozvětvení. Kabel se na koridor napojí kolmicí sám, jen skrz stěnu ne: s `keepBehind` zůstane
 * vstup do rozvaděče zezadu jako úsek trasy.
 */
function withoutSpurs(
  net: Net,
  used: ReadonlySet<number>,
  maxMm: number,
  keepBehind = false,
): Set<number> {
  const out = new Set(used);
  const ends = new Set(net.device.values());
  const onto = (i: number) => {
    const x = net.arcs[i]!;
    return out.has(i) && (x.kind === 'net' || (x.kind === 'vertical' && x.len < 1));
  };
  for (const start of [...ends].sort((a, b) => a - b)) {
    const first = net.adj[start]!.filter((i) => out.has(i) && net.arcs[i]!.kind === 'net');
    if (first.length !== 1) continue;
    if (keepBehind && net.arcs[first[0]!]!.behind) continue;
    const list: number[] = [];
    let node = start;
    let arc: number | undefined = first[0]!;
    let len = 0;
    while (arc !== undefined) {
      const x: Arc = net.arcs[arc]!;
      list.push(arc);
      len += x.len;
      node = x.a === node ? x.b : x.a;
      const here: number = arc;
      const next: number[] = ends.has(node)
        ? []
        : net.adj[node]!.filter((i) => i !== here && onto(i));
      if (!next.length) list.length = 0;
      // prostup stěnou musí zůstat v trase, kabel se skrz stěnu sám nenapojí
      const straight: boolean =
        next.length === 1 && net.arcs[next[0]!]!.dir === x.dir && !net.arcs[next[0]!]!.wall;
      arc = straight ? next[0] : undefined;
    }
    if (len <= maxMm) for (const i of list) out.delete(i);
  }
  return out;
}

function pathLength(net: Net, path: readonly number[]) {
  return path.reduce((mm, i) => mm + net.arcs[i]!.len, 0);
}

/**
 * Pročištění společných koridorů: každý zkusí zrušit a jeho kabely převést jinudy. Změnu nechá, jen
 * když ubude koridorů nebo jejich délky víc, než kolik přibude kabelu.
 */
function prune(net: Net, jobs: readonly Job[], set: AutoRouteSettings, usage: Usage): void {
  const w = net.weights;
  const max = set.wallOffsetMm + SPUR_EXTRA_MM;
  /** Koridory jako skupiny úseků bez ohybu a rozvětvení. */
  const runs = (): number[][] => {
    const used = withoutSpurs(net, new Set(jobs.flatMap((j) => j.path)), max);
    const flat = [...used]
      .filter((i) => net.arcs[i]!.kind === 'net' && !net.arcs[i]!.direct)
      .sort((a, b) => a - b);
    const at = new Map<number, number[]>();
    for (const i of flat)
      for (const n of [net.arcs[i]!.a, net.arcs[i]!.b]) at.set(n, [...(at.get(n) ?? []), i]);
    const done = new Set<number>();
    return flat.flatMap((first) => {
      if (done.has(first)) return [];
      const list = [first];
      done.add(first);
      for (const i of list)
        for (const n of [net.arcs[i]!.a, net.arcs[i]!.b]) {
          const l = at.get(n)!;
          const next = l.find((x) => x !== i);
          if (l.length !== 2 || next === undefined || done.has(next)) continue;
          if (net.arcs[next]!.dir !== net.arcs[i]!.dir) continue;
          done.add(next);
          list.push(next);
        }
      return [list];
    });
  };
  const price = (list: readonly number[][]) =>
    list.reduce((n, r) => n + CORRIDOR_MM + r.reduce((m, i) => m + net.arcs[i]!.base, 0), 0) +
    w.cable * jobs.reduce((n, j) => n + pathLength(net, j.path), 0);
  const lay = (j: Job, path: number[]) => {
    usage.add(net, j.path, j.from, j.circuit, -1);
    j.path = path;
    usage.add(net, j.path, j.from, j.circuit, 1);
  };
  let list = runs();
  let best = price(list);
  for (let sweep = 0; sweep < PRUNE_SWEEPS; sweep++) {
    let better = false;
    for (const run of list) {
      const ban = new Set(run);
      const without = (j: Job) => (j.outside ? new Set([...ban, ...j.outside]) : ban);
      const moved = jobs.filter((j) => j.path.some((i) => ban.has(i)));
      if (!moved.length) continue;
      const before = moved.map((j) => j.path);
      for (const j of moved) lay(j, []);
      const ok = moved.every((j) => {
        const hit = shortest(net, j.from, new Set([j.to]), set, usage, j.circuit, without(j)).get(
          j.to,
        );
        if (!hit || pathLength(net, hit.path) > j.maxLengthMm) return false;
        lay(j, hit.path);
        return true;
      });
      const next = ok ? runs() : list;
      const cost = ok ? price(next) : Infinity;
      if (cost < best - 1) {
        best = cost;
        better = true;
      } else moved.forEach((j, i) => lay(j, before[i]!));
    }
    if (!better) return;
    list = runs();
  }
}

/** Uzly a úseky modelu z použitých úseků sítě; uzly uprostřed rovné čáry se vynechají. */
function emit(
  net: Net,
  used: ReadonlySet<number>,
  circuits: (arc: number) => string[],
  laying: AutoRouteLaying,
  /** Výška úseků podlaží, jak se ukládá do uzlu. */
  zOf: (floorId: Id) => number,
  ids: IdGenerator,
) {
  const stay = new Set(net.ends);
  const idOf = new Map<number, Id>();
  const arcs = [...used].sort((a, b) => a - b);
  const vertical = arcs.filter((i) => net.arcs[i]!.kind === 'vertical');
  const flat = arcs.filter((i) => net.arcs[i]!.kind === 'net');
  for (const i of vertical) {
    const x = net.arcs[i]!;
    stay.add(x.a);
    // uzel nakreslené trasy ve stejné výšce: nové úseky navážou rovnou na něj
    if (x.len < 1 && !idOf.has(x.a)) idOf.set(x.a, net.nodes[x.b]!.existing!);
  }
  const at = new Map<number, number[]>();
  for (const i of flat)
    for (const n of [net.arcs[i]!.a, net.arcs[i]!.b]) at.set(n, [...(at.get(n) ?? []), i]);
  const middle = (n: number) => {
    const l = at.get(n)!;
    return (
      !stay.has(n) &&
      l.length === 2 &&
      net.arcs[l[0]!]!.dir === net.arcs[l[1]!]!.dir &&
      circuits(l[0]!).join() === circuits(l[1]!).join()
    );
  };
  const payload: Omit<ApplyRouteNetPayload, 'removeEdges'> = { nodes: [], routes: [], edges: [] };
  const arcsOf = new Map<Id, number[]>();
  const nodeId = (n: number): Id => {
    const hit = net.nodes[n]!.existing ?? idOf.get(n);
    if (hit) return hit;
    const id = ids.next();
    idOf.set(n, id);
    const { floorId, x, y } = net.nodes[n]!;
    payload.nodes.push({ id, floorId, x, y, zMm: zOf(floorId) });
    return id;
  };
  const routes = new Map<string, Id>();
  const add = (a: number, b: number, kind: Exclude<RouteLaying, 'riser'>, list: number[]) => {
    const from = nodeId(a);
    const to = nodeId(b);
    if (from === to) return;
    const { floorId } = net.nodes[a]!;
    const own = circuits(list[0]!);
    // silnoproud, slaboproud a společné úseky mají vlastní trasu: oddělení se zadává jen u společné
    const discipline = !own.some(isLowCircuit)
      ? 'electrical'
      : own.every(isLowCircuit)
        ? 'lowVoltage'
        : 'all';
    const key = `${floorId}:${discipline}`;
    let routeId = routes.get(key);
    if (!routeId) {
      routeId = ids.next();
      routes.set(key, routeId);
      payload.routes.push(
        discipline === 'electrical' ? { id: routeId } : { id: routeId, discipline },
      );
    }
    const id = ids.next();
    payload.edges.push({ id, routeId, a: from, b: to, laying: kind, circuits: own });
    arcsOf.set(id, list);
  };
  const done = new Set<number>();
  for (const first of flat) {
    if (done.has(first)) continue;
    const walk = (node: number): { end: number; list: number[] } => {
      const list: number[] = [];
      let n = node;
      let i = first;
      while (middle(n)) {
        const next: number = at.get(n)!.find((x) => x !== i)!;
        list.push(next);
        n = net.arcs[next]!.a === n ? net.arcs[next]!.b : net.arcs[next]!.a;
        i = next;
      }
      return { end: n, list };
    };
    const l = walk(net.arcs[first]!.a);
    const r = walk(net.arcs[first]!.b);
    const list = [...l.list, first, ...r.list];
    for (const i of list) done.add(i);
    add(l.end, r.end, laying, list);
  }
  for (const i of vertical) {
    const x = net.arcs[i]!;
    if (x.len >= 1) add(x.a, x.b, 'wallChase', [i]);
  }
  return { payload, arcsOf };
}

interface Job {
  key: string;
  laying: AutoRouteLaying;
  deviceId: Id;
  circuit: string;
  label: string;
  from: number;
  to: number;
  path: number[];
  /** Limit zajížďky při sdílení a slučování koridorů. */
  maxLengthMm: number;
  /** Úseky ven z místnosti, když jsou oba konce v ní a dá se zůstat uvnitř. */
  outside?: ReadonlySet<number>;
}

/**
 * Po zkrácení sítě se kabel může přichytit na jiný, bližší koridor, ale pak
 * po něm objíždět místnost. V takovém případě zachováme navrženou odbočku.
 */
function restoreSpurs(
  { jobs, used, net }: { jobs: readonly Job[]; used: Set<number>; net: Net },
  cables: ReadonlyMap<string, RoutedCable>,
): boolean {
  const size = used.size;
  for (const job of jobs) {
    const cable = cables.get(job.key);
    if (!cable || cable.lintelDetour || !job.path.length) continue;
    const missing = job.path.filter((i) => !used.has(i) && net.arcs[i]!.kind === 'net');
    if (!missing.length) continue;
    if (cable.status !== 'noRoute') {
      // Srovnávat stejné konce v jedné rovině. Půdorys vede k přívodu
      // rámečku, zatímco points zahrnují i propojku ke konkrétní zásuvce.
      const points = cable.planPoints ?? cable.points;
      const start = net.nodes[job.from]!,
        end = net.nodes[job.to]!;
      if (
        points.some((q) => q.floorId !== start.floorId) ||
        distance(points[0]!, start) > 1 ||
        distance(points.at(-1)!, end) > 1
      )
        continue;
      const flat = points.slice(1).reduce((n, q, i) => n + distance(points[i]!, q), 0);
      if (flat <= pathLength(net, job.path) + 1) continue;
    }
    for (const i of missing) used.add(i);
  }
  return used.size > size;
}

/** Volné datové a televizní porty propojí do racku stejně jako Navrhnout kabeláž v pohledu Rack. */
function wireRacks(project: Project, opts: AutoRouteOptions) {
  const before = openPorts(project, opts);
  if (!before.count)
    return { state: project, commands: [], warnings: [], connected: 0, addedDevices: [] };
  const plan = proposeCabling(project, opts);
  const open = new Set(openPorts(plan.preview, opts).deviceIds);
  return {
    state: plan.preview,
    commands: plan.commands,
    warnings: plan.warnings,
    connected: before.deviceIds.filter((id) => !open.has(id)).length,
    addedDevices: plan.changes.flatMap((c) => {
      if (c.kind !== 'addRackDevice') return [];
      const rack = plan.preview.racks[c.rackId]?.label ?? '?';
      return [`${rack}/${plan.preview.rackDevices[c.id]?.label ?? '?'}`];
    }),
  };
}

/** Nové zásuvky přidá k volnému obvodu téže místnosti. Zbytek rozdělí návrh zapojení. */
function wireSockets(project: Project, opts: AutoRouteOptions) {
  const ctx = { ids: opts.ids, actor: 'automation' as const };
  const commands: Command[] = [];
  const warnings: AutoRouteWarning[] = [];
  let state = project;
  const loose = routedCircuits(project, opts).unconnected;
  if (!loose.length) return { state, commands, warnings, connected: 0, addedDevices: [] };
  // začátek nedokončeného řetězu: připojením prvního prvku se připojí i ostatní
  const roots = () =>
    new Set(
      routedCircuits(state, opts).unconnected.flatMap((id) => {
        const root = traceToPanel(state, id).path.at(-1) ?? id;
        return connectionOfDevice(state, root) ? [] : [root];
      }),
    );

  const infos = deviceInfos(project, opts.itemOf);
  const plain = (id: Id) => {
    const item = opts.itemOf(project.devices[id]?.catalogCode ?? '');
    return item?.category === 'socket' && circuitKindOf(item) === 'socket';
  };
  const limit = ruleParam(
    opts.profile,
    project.rulesOverrides,
    'CIRCUIT.MAX_OUTLETS_SOCKET',
    'maxOutlets',
  );
  const max = typeof limit === 'number' && limit > 0 ? limit : Infinity;
  const followers = new Set(
    assemblyGroups(project, opts.itemOf).flatMap((g) => g.memberIds.filter((m) => m !== g.leadId)),
  );
  for (const id of [...roots()].sort()) {
    const me = infos.get(id)!;
    if (!plain(id) || followers.has(id) || me.roomId === null) continue;
    const near = routedCircuits(state, opts)
      .circuits.filter((c) => {
        const all = circuitDevices(state, c.terminal);
        // vývod s podružným rozvaděčem zásuvky nedostane
        return (
          c.outlets.every(plain) &&
          all.every((id) => plain(id) && infos.get(id)?.roomId === me.roomId) &&
          all.length < max
        );
      })
      .flatMap((c) => c.outlets)
      .map((s) => infos.get(s)!)
      .filter((s) => s.roomId === me.roomId)
      .sort((a, b) => distance(a, me) - distance(b, me) || a.id.localeCompare(b.id))[0];
    if (!near) continue;
    const c = connectDevice({ deviceId: id, to: { kind: 'device', deviceId: near.id } });
    commands.push(c);
    state = execute(state, c, ctx).state;
  }

  const addedDevices: string[] = [];
  const only = roots();
  if (only.size) {
    const wiring = proposeWiring(state, { ...opts, only, skipProtection: true });
    commands.push(...wiring.commands);
    state = wiring.preview;
    for (const c of wiring.changes) if (c.kind === 'addPanelDevice') addedDevices.push(c.label);
    // příkony se tras netýkají, hlídá je návrh zapojení
    warnings.push(...wiring.warnings.filter((w) => w.code !== 'powerUnknown'));
  }
  const connected = loose.length - routedCircuits(state, opts).unconnected.length;
  return { state, commands, warnings, connected, addedDevices };
}

export function proposeRoutes(source: Project, opts: AutoRouteOptions): AutoRoutePlan {
  const plan = proposeNetwork(source, opts);
  // neproveditelný návrh nic nemění; samotné trasy do rozvaděče nesahají
  if (opts.routesOnly || plan.warnings.some((w) => w.code === 'bendRadius')) return plan;
  // jištění až podle hotových tras: dovolený proud závisí na uložení a souběhu kabelů
  const guard = proposeProtection(plan.preview, opts);
  return {
    ...plan,
    commands: [...plan.commands, ...guard.commands],
    preview: guard.preview,
    warnings: [...plan.warnings, ...guard.warnings],
    protection: guard.changes,
  };
}

function proposeNetwork(source: Project, opts: AutoRouteOptions): AutoRoutePlan {
  const plan = planNetwork(source, opts);
  if (!plan.manualOrder.length) return plan;

  // Odhad 2-opt nezná výsledné koridory, drážky ani svislice. Srovnáme proto
  // skutečné kabely s týmž návrhem bez změny pořadí.
  opts.progress?.('compare');
  const baseline = planNetwork(source, {
    ...opts,
    progress: () => {},
    manualSocketCircuit: undefined,
  });
  const lengths = (p: Project) =>
    new Map(
      routeAll(p, opts)
        .filter((c) => c.kind === 'power')
        .map((c) => [c.deviceId, c.lengthMm]),
    );
  const prev = lengths(baseline.preview);
  const next = lengths(plan.preview);
  const sum = (ids: Id[], lookup: Map<Id, number | null>) =>
    ids.reduce((n, id) => n + (lookup.get(id) ?? Infinity), 0);
  for (const order of plan.manualOrder) {
    if (!(sum(order.after, next) + 1 < sum(order.before, prev))) return baseline;
  }
  return plan;
}

function planNetwork(source: Project, opts: AutoRouteOptions): AutoRoutePlan {
  opts.progress?.('graph');
  const wired = opts.routesOnly
    ? { state: source, commands: [], warnings: [], connected: 0, addedDevices: [] }
    : wireSockets(source, opts);
  const bus =
    !opts.routesOnly &&
    Object.values(wired.state.devices).some((d) => isKnxDevice(opts.itemOf(d.catalogCode)))
      ? proposeWiring(wired.state, { ...opts, busOnly: true })
      : null;
  const racks = opts.routesOnly ? null : wireRacks(bus?.preview ?? wired.state, opts);
  const project = racks?.state ?? wired.state;
  const set = autoRouteSettings(project);
  if (opts.routesOnly) set.topology = 'keep';
  const ctx = { ids: opts.ids, actor: 'automation' as const };
  const warnings: AutoRouteWarning[] = [
    ...wired.warnings,
    ...(bus?.warnings ?? []),
    ...(racks?.warnings ?? []),
  ];
  const ports = openPorts(project, opts);
  // chybějící rack už řekl návrh kabeláže
  if (ports.count && !warnings.some((w) => w.code === 'noRack'))
    warnings.push({
      code: 'portsUnlinked',
      params: { count: ports.count },
      deviceIds: ports.deviceIds,
    });
  const replaced = replaceableEdges(project);
  const kept = Object.values(project.routeEdges).filter(
    (e) => (e.laying === 'floorConduit' || e.laying === 'ceilingConduit') && !replaced.has(e.id),
  ).length;
  const first = routedCircuits(project, opts);
  if (first.unconnected.length)
    warnings.push({
      code: 'unconnected',
      params: { count: first.unconnected.length },
      deviceIds: first.unconnected,
    });

  const open = Object.values(project.panels)
    .filter((x) => panelFeeder(project, x.deviceId)?.terminal === null)
    .sort((a, b) => byLabel(a.label, b.label));
  if (open.length)
    warnings.push({
      code: 'feederNoBreaker',
      params: { panels: open.map((x) => x.label).join(', ') },
      deviceIds: open.map((x) => x.deviceId).filter((id) => project.devices[id]),
    });

  // místa, která síť potřebuje: prvky obvodů a jejich rozvaděče
  const places = new Set<Id>();
  for (const c of first.circuits) {
    const panel = panelDeviceOf(project, c.terminal);
    if (panel) places.add(panel);
    for (const d of c.devices) places.add(frameFeed(project, d).id);
  }
  for (const s of cableSpecs(project, opts.itemOf)) {
    if (s.kind !== 'bus' && s.kind !== 'data' && s.kind !== 'coax') continue;
    places.add(frameFeed(project, s.deviceId).id);
    places.add(frameFeed(project, s.toDeviceId).id);
  }
  const nets = new Map<AutoRouteLaying, Net>();
  const netOf = (laying: AutoRouteLaying): Net => {
    const net = nets.get(laying) ?? buildNet(project, set, laying, places, replaced);
    nets.set(laying, net);
    return net;
  };

  let base = project;
  const commands: Command[] = [
    ...wired.commands,
    ...(bus?.commands ?? []),
    ...(racks?.commands ?? []),
  ];
  const topology = topologyCommands(project, opts, set, netOf('floorConduit'), first.circuits);
  for (const c of topology.manualCommands) {
    commands.push(c);
    base = execute(base, c, { ...ctx, actor: 'user' }).state;
  }
  for (const c of topology.commands) {
    commands.push(c);
    base = execute(base, c, ctx).state;
  }
  if (topology.locked)
    warnings.push({ code: 'topologyLocked', params: { count: topology.locked } });

  // kabely zásuvkových obvodů podle (případně nového) připojení
  const circuitOf = new Map<Id, RoutedCircuit>();
  for (const c of routedCircuits(base, opts).circuits)
    for (const d of c.devices) circuitOf.set(d, c);
  const jobs: Job[] = [];
  const rooms = deviceInfos(base, opts.itemOf);
  const exits = new Map<Net, Set<number>>();
  const leaving = (net: Net) => {
    const set = exits.get(net) ?? new Set(net.arcs.flatMap((x, i) => (x.leaves ? [i] : [])));
    exits.set(net, set);
    return set;
  };
  // V podlaze zkusíme nejdřív průchody bez vrtání. Přímé propojky krabic
  // skrz stěnu neleží v podlaze.
  const floor = netOf('floorConduit');
  const drill = new Set(floor.arcs.flatMap((x, i) => (x.wall && !x.direct ? [i] : [])));
  const userCables: Id[] = [];
  const drawnCables: Id[] = [];
  let ceilingPanel = false;
  const unreachable: { label: string; sameFloor: boolean; deviceId: Id }[] = [];
  const entities = cablesByEndpoint(base);
  const rackAt = new Map(Object.values(base.racks).map((r) => [r.deviceId, r]));
  for (const s of cableSpecs(base, opts.itemOf)) {
    const line = s.kind === 'bus' && s.lineId ? base.busLines[s.lineId] : undefined;
    const rack = s.kind === 'data' || s.kind === 'coax' ? rackAt.get(s.toDeviceId) : undefined;
    const target = line
      ? { key: 'bus:' + line.id, label: 'KNX ' + line.area + '.' + line.line }
      : s.kind === 'power' || s.kind === 'signal'
        ? circuitOf.get(s.deviceId)
        : rack && rackCircuit(rack);
    if (!target) continue;
    const { key: circuit, label } = target;
    const a = frameFeed(base, s.deviceId);
    const b = frameFeed(base, s.toDeviceId);
    if (a.id === b.id) continue;
    const own = entities.get(endpointKey(s));
    const plane = routePlanes(base, s, own ?? null)[0];
    const laying = AUTO_ROUTE_LAYINGS.find((x) => x === plane);
    // volné, zamčené a po zvolené trase vedené kabely si určil uživatel
    if (own?.free || own?.frozen || own?.viaRoutes.length || !laying) {
      if (s.kind === 'power' && own?.free && !own.locked && !own.frozen)
        drawnCables.push(s.deviceId);
      else userCables.push(s.deviceId);
      continue;
    }
    if (s.toPanel && b.entry === 'ceilingConduit' && laying !== b.entry) ceilingPanel = true;
    const net = netOf(laying);
    const from = net.device.get(a.id);
    const to = net.device.get(b.id);
    if (from === undefined || to === undefined) {
      unreachable.push({ label, sameFloor: true, deviceId: s.deviceId });
      continue;
    }
    const job: Job = {
      key: endpointKey(s),
      laying,
      circuit,
      label,
      deviceId: s.deviceId,
      from,
      to,
      path: [],
      maxLengthMm: Infinity,
    };
    // rozvod místnosti zůstává v ní, k sousedům jde jen kabel, který tam má druhý konec
    const room = rooms.get(a.id)?.roomId;
    if (room && room === rooms.get(b.id)?.roomId) {
      const outside = leaving(net);
      if (shortest(net, from, new Set([to]), set, null, circuit, outside).has(to))
        job.outside = outside;
    }
    if (
      !job.outside &&
      net === floor &&
      set.allowDoors &&
      drill.size &&
      shortest(net, from, new Set([to]), set, null, circuit, drill).has(to)
    )
      job.outside = drill;
    jobs.push(job);
  }
  if (ceilingPanel) warnings.push({ code: 'panelCeilingEntry', params: {} });
  if (drawnCables.length)
    warnings.push({
      code: 'drawnCables',
      params: { count: drawnCables.length },
      deviceIds: drawnCables,
    });
  if (userCables.length)
    warnings.push({
      code: 'userCables',
      params: { count: userCables.length },
      deviceIds: [...new Set(userCables)],
    });
  // páteř dají nejdelší kabely, kratší se do ní stáhnou
  // I samostatný návrh má respektovat již nakreslené chráničky.
  opts.progress?.('paths');
  const emptyUsage = new Usage();
  const alone = new Map<Job, { cost: number; path: number[] }>();
  for (const j of jobs) {
    const net = netOf(j.laying);
    const hit = shortest(net, j.from, new Set([j.to]), set, emptyUsage, j.circuit, j.outside).get(
      j.to,
    );
    if (
      hit &&
      set.sharedCorridors &&
      !['minCrossings', 'reuse', 'minPenetrations', 'maintenance', 'installation'].includes(
        set.mode,
      )
    ) {
      const length = pathLength(net, hit.path);
      // Při slučování neobjíždět místnost. V režimu kratších kabelů necháme
      // malou toleranci pro souběhy, aby kvůli centimetrům nevznikal další koridor.
      const extra =
        set.mode === 'shortest' ? Math.min(50, length * 0.05) : Math.min(1000, length * 0.15);
      j.maxLengthMm = length + extra;
    }
    if (hit) alone.set(j, hit);
  }
  const costOf = (job: Job) => Math.round(alone.get(job)?.cost ?? Infinity);
  jobs.sort(
    (x, y) =>
      (set.sharedCorridors ? costOf(y) - costOf(x) || 0 : 0) ||
      byLabel(x.label, y.label) ||
      x.circuit.localeCompare(y.circuit) ||
      x.from - y.from ||
      x.to - y.to,
  );

  // postupné vedení s ohledem na už vedené kabely; další průchody první kabely přehodnotí
  const usages = new Map(AUTO_ROUTE_LAYINGS.map((l) => [l, new Usage()]));
  opts.progress?.('optimize');
  for (let round = 0; round < ROUNDS; round++)
    for (const j of jobs) {
      const net = netOf(j.laying);
      const usage = usages.get(j.laying)!;
      if (round) usage.add(net, j.path, j.from, j.circuit, -1);
      const hit = shortest(net, j.from, new Set([j.to]), set, usage, j.circuit, j.outside).get(
        j.to,
      );
      if (!hit && !round)
        unreachable.push({
          label: j.label,
          deviceId: j.deviceId,
          sameFloor: net.nodes[j.from]!.floorId === net.nodes[j.to]!.floorId,
        });
      j.path =
        hit && pathLength(net, hit.path) > j.maxLengthMm ? alone.get(j)!.path : (hit?.path ?? []);
      usage.add(net, j.path, j.from, j.circuit, 1);
    }
  const planes = AUTO_ROUTE_LAYINGS.map((laying) => ({
    laying,
    jobs: jobs.filter((j) => j.laying === laying),
  })).filter((x) => x.jobs.length > 0);
  if (set.sharedCorridors)
    for (const x of planes) prune(netOf(x.laying), x.jobs, set, usages.get(x.laying)!);
  /** Obvod a místnost prvku, ke kterému se nedá dostat. */
  const where = (u: (typeof unreachable)[number]) => {
    const i = rooms.get(u.deviceId);
    const name = [i?.roomNumber, i?.roomName]
      .filter((x, k, l) => x && l.indexOf(x) === k)
      .join(' ');
    return name ? `${u.label} – ${name}` : u.label;
  };
  /** Důvod se neodhaduje: když může jít o zónu i o zakázaný prostup, řekne se obojí. */
  const reason = (list: typeof unreachable): NoPathReason => {
    const floors = new Set(list.map((u) => project.devices[u.deviceId]?.floorId));
    const zone = Object.values(project.protectionZones).some(
      (z) => applies(z, 'power') && floors.has(z.floorId),
    );
    const wall = !set.allowWalls;
    return zone && wall ? 'zoneOrWall' : zone ? 'zone' : wall ? 'wall' : 'other';
  };
  for (const sameFloor of [true, false]) {
    const list = unreachable.filter((u) => u.sameFloor === sameFloor);
    if (!list.length) continue;
    warnings.push({
      code: sameFloor ? 'noPath' : 'noRiser',
      params: {
        count: list.length,
        circuits: [...new Set(list.map(where))].sort(byLabel).join(', '),
        ...(sameFloor ? { reason: reason(list) } : {}),
      },
      deviceIds: [...new Set(list.map((u) => u.deviceId))],
    });
  }
  if (!set.sharedCorridors) {
    const both = new Set(
      jobs
        .filter((j) =>
          j.path.some(
            (i) => netOf(j.laying).arcs[i]!.dir !== 0 && usages.get(j.laying)!.shared(i, j.circuit),
          ),
        )
        .map((j) => j.label),
    );
    if (both.size)
      warnings.push({
        code: 'sharedUnavoidable',
        params: { circuits: [...both].sort(byLabel).join(', ') },
      });
  }

  // po síti kabely vede `routeAll`; úseky, které nepoužije žádný kabel, do modelu nepatří
  const removeEdges = [...replaced].sort();
  // společným koridorem smí kterýkoli obvod, oddělené koridory patří svým obvodům
  const everyone = [...new Set(jobs.filter((j) => j.path.length).map((j) => j.circuit))].sort();
  const layers = planes.map(({ laying, jobs: list }) => {
    const net = netOf(laying);
    const circuitsOf = new Map<number, Set<string>>();
    for (const j of list)
      for (const i of j.path) circuitsOf.set(i, (circuitsOf.get(i) ?? new Set()).add(j.circuit));
    return {
      laying,
      net,
      jobs: list,
      used: withoutSpurs(
        net,
        new Set(list.flatMap((j) => j.path)),
        set.wallOffsetMm + SPUR_EXTRA_MM,
        true,
      ),
      circuits: (i: number) =>
        set.sharedCorridors ? everyone : [...(circuitsOf.get(i) ?? [])].sort(),
    };
  });
  // uložená výška je čistá podlaha nebo strop: skutečnou hloubku dá skladba (`conduitZ`)
  const zOf = (laying: AutoRouteLaying) => (floorId: Id) =>
    laying === 'floorConduit' ? 0 : project.floors[floorId]!.clearHeightMm;
  opts.progress?.('verify');
  let preview = base;
  let added = 0;
  let holes = 0;
  for (let pass = 0; pass < 3; pass++) {
    const parts = layers.map((l) =>
      emit(l.net, l.used, l.circuits, l.laying, zOf(l.laying), opts.ids),
    );
    const cmd = applyRouteNet({
      removeEdges,
      nodes: parts.flatMap((x) => x.payload.nodes),
      routes: parts.flatMap((x) => x.payload.routes),
      edges: parts.flatMap((x) => x.payload.edges),
    });
    preview = execute(base, cmd, ctx).state;
    added = cmd.payload.edges.length;
    const cables = routeAll(preview, opts);
    if (pass === 0) {
      const byEnd = new Map(cables.map((c) => [endpointKey(c), c]));
      let restored = false;
      for (const layer of layers) if (restoreSpurs(layer, byEnd)) restored = true;
      if (restored) continue;
    }
    const inUse = new Set(cables.flatMap((c) => c.edgeIds));
    const idle = parts.map(
      (x) => new Set([...x.arcsOf].flatMap(([id, list]) => (inUse.has(id) ? [] : list))),
    );
    if (pass === 2 || idle.every((x) => x.size === 0)) {
      if (added || removeEdges.length) commands.push(cmd);
      holes = layers.reduce((n, l) => n + [...l.used].filter((i) => l.net.arcs[i]!.wall).length, 0);
      break;
    }
    layers.forEach((l, k) => {
      l.used = new Set([...l.used].filter((i) => !idle[k]!.has(i)));
    });
  }

  // Ověřit až skutečnou cestu včetně svislic a změn po slučování koridorů.
  if (Object.keys(set.bendRadiiMm ?? {}).length) {
    const planned = new Set(jobs.map((j) => j.key));
    const failed = routeAll(preview, opts).filter(
      (c) =>
        planned.has(endpointKey(c)) &&
        reviewRoute(preview, c).checks.some(
          (check) => check.rule === 'PLAN.BEND' && check.status === 'FAIL',
        ),
    );
    if (failed.length) {
      warnings.push({
        code: 'bendRadius',
        deviceIds: failed.map((c) => c.deviceId),
        params: { count: failed.length },
      });
      return {
        commands: [],
        preview: source,
        warnings,
        drawnCables: [],
        added: 0,
        removed: 0,
        kept: Object.keys(source.routeEdges).length,
        connected: 0,
        addedDevices: [],
        protection: [],
        rewired: 0,
        manualCommands: [],
        manualOrder: [],
      };
    }
  }
  if (jobs.some((j) => isLowCircuit(j.circuit))) {
    const cables = routeAll(preview, opts);
    const mixed = separationEdges(preview, cables);
    const low = cables.filter(
      (c) => isLowVoltageCable(c.kind) && c.edgeIds.some((e) => mixed.has(e)),
    );
    if (low.length) warnings.push({ code: 'separationMissing', params: { count: low.length } });
  }
  if (holes) warnings.push({ code: 'wallPenetrations', params: { count: holes } });
  const unknown = new Set(
    jobs
      .filter((j) => j.laying === 'floorConduit')
      .flatMap((j) => j.path)
      .map((i) => netOf('floorConduit').nodes[netOf('floorConduit').arcs[i]!.a]!.floorId)
      .filter((f) => !project.floors[f]!.conduitLayers),
  );
  if (unknown.size)
    warnings.push({
      code: 'floorBuildUpUnknown',
      params: {
        floors: project.floorOrder
          .filter((f) => unknown.has(f))
          .map((f) => project.floors[f]!.name)
          .join(', '),
      },
    });
  return {
    commands,
    preview,
    warnings,
    drawnCables,
    added,
    removed: removeEdges.length,
    kept,
    connected: wired.connected + (racks?.connected ?? 0),
    addedDevices: [...wired.addedDevices, ...(racks?.addedDevices ?? [])],
    protection: [],
    rewired: topology.commands.length + topology.manualCommands.length,
    manualCommands: topology.manualCommands,
    manualOrder: topology.manualOrder,
  };
}
