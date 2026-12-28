import {
  type Command,
  type IdGenerator,
  type Id,
  type LinePhase,
  type LoadGroup,
  type LoadSettings,
  type LoadSettingsPatch,
  type PanelDevice,
  type Phase,
  type Project,
  CommandError,
  DEFAULT_LOAD_SETTINGS,
  LINE_PHASES,
  LOAD_GROUPS,
  canAutomationModify,
  defineCommand,
  demandFactorSchema,
  execute,
  isId,
  loadSettingsPatch,
  loadSettingsSchema,
} from '@ed/core';
import { z } from 'zod';
import { cableSizingSettings } from './cable-sizing';
import {
  cableTerminal,
  childrenIndex,
  circuitDevices,
  isPowered,
  terminalLabel,
  traceToPanel,
} from './connections';
import { type ItemOf, devicePowerW } from './led';
import { devicePhase } from './panel/circuits';
import { channelBreaker } from './panel/supply';
import { socketLoad } from './socket-load';
import { circuitAt, setCircuitPhase } from './wiring-commands';

/**
 * Bilance příkonů celé stavby: instalovaný a soudobý příkon po obvodech, rozvaděčích a fázích,
 * návrh hlavního jističe a vyvážení fází.
 *
 * Soudobý příkon obvodu = instalovaný × soudobost obvodu (jinak druhu spotřeby). Každý rozvaděč
 * součet svých obvodů a podružných rozvaděčů násobí svou soudobostí. Nezadaný součinitel se
 * nenahrazuje odhadem: počítá se plný příkon, tedy horní mez, a výsledek nese `demandFactor`.
 * Zásuvka s typem zatížení má příkon i soudobost odhadem podle typu a výsledek nese `estimate`.
 * Proud fáze I = P / (Uf · cosφ), u souměrné zátěže totéž co P / (√3 · Us · cosφ).
 */

/** Vztah pro proud podle cenového rozhodnutí ERÚ (tam s cosφ = 1). */
export const MAIN_BREAKER_CURRENT_SOURCE =
  'ERÚ, cenové rozhodnutí pro sítě NN účinné od 1. 1. 2025, příloha č. 1';
/** Jmenovité proudy hlavního jističe před elektroměrem, A. */
export const MAIN_BREAKER_RATINGS_A = [
  6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125,
] as const;
export const MAIN_BREAKER_RATINGS_SOURCE =
  'ČEZ Distribuce, Připojovací podmínky NN 23_28-0013r03, kap. 9.1 (ČSN EN 60898-1, charakteristika B)';

export type PhaseWatts = Record<LinePhase, number>;
export type LoadGap =
  /** prvky bez příkonu */
  | 'power'
  /** prvky nepřipojené k rozvaděči */
  | 'unconnected'
  /** soudobost nezadaná, počítá se plný příkon */
  | 'demandFactor'
  /** příkon nebo soudobost zásuvek odhadem podle typu zatížení */
  | 'estimate'
  /** obvod bez fáze */
  | 'phase'
  /** rozdělení jednofázových prvků nebo dvoufázového vývodu na fáze není známé */
  | 'phaseSplit'
  /** podružný rozvaděč bez vývodu nebo vývod bez fáze */
  | 'feed'
  | 'powerFactor';
/** Proč vyvážení obvod nepřesune. */
export type FixedReason = 'multiPhase' | 'locked' | 'manual' | 'devicePhases' | 'feed';

export interface CircuitLoad {
  panelDeviceId: Id;
  panelId: Id;
  circuit: string;
  /** Skutečná fáze ve stavbě: pod jednofázovým přívodem jeho fáze. */
  phase: Phase | null;
  /** Součet známých příkonů, W. */
  installedW: number;
  /** Příkon zadaný uživatelem místo součtu z katalogu. */
  declared: boolean;
  unknown: number;
  /** Výsledná soudobost obvodu; bez známého příkonu součinitel, který by platil. */
  demandFactor: number;
  demandW: number;
  gaps: LoadGap[];
  fixed: FixedReason | null;
}

export interface PanelLoad {
  /** Null = celá stavba za hlavním jističem. */
  panelId: Id | null;
  parentId: Id | null;
  label: string;
  demandFactor: number | null;
  /** Vlastní obvody i podružné rozvaděče. */
  installedW: number;
  demandW: number;
  installed: PhaseWatts;
  demand: PhaseWatts;
  /** Soudobý příkon obvodů bez fáze, W; ve fázích chybí. */
  unassignedW: number;
  /** Rozdíl nejvíc a nejméně zatížené fáze vůči nejzatíženější, %. */
  imbalancePct: number;
  /** Null bez účiníku. */
  currentA: PhaseWatts | null;
}

export interface MainBreaker {
  /** Zadaný hlavní jistič, A. */
  currentA: number | null;
  powerFactor: number | null;
  /** Proud nejzatíženější fáze, A. */
  loadA: number | null;
  /** S rezervou, A. */
  requiredA: number | null;
  /** Nejbližší vyšší jmenovitý proud; null = nelze určit nebo nad řadou. */
  recommendedA: number | null;
  aboveSeries: boolean;
  /** Vyhovuje zadaný jistič? */
  status: 'ok' | 'over' | 'unknown';
  gaps: LoadGap[];
}

export interface LoadReport {
  settings: LoadSettings;
  building: PanelLoad;
  panels: PanelLoad[];
  circuits: CircuitLoad[];
  /** Napájené prvky, které nevedou do žádného rozvaděče. */
  unconnected: Id[];
  main: MainBreaker;
}

export interface LoadOptions {
  itemOf: ItemOf;
}

const EPS = 1e-6;
const zero = (): PhaseWatts => ({ L1: 0, L2: 0, L3: 0 });
const isBreaker = (pd: PanelDevice) => pd.kind === 'breaker' || pd.kind === 'rcbo';
const cmp = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });
const isLine = (ph: Phase | null): ph is LinePhase => ph !== null && ph !== '3f';

export const loadSettings = (p: Project): LoadSettings => p.loads ?? DEFAULT_LOAD_SETTINGS;

export function imbalancePct(w: PhaseWatts): number {
  const max = Math.max(w.L1, w.L2, w.L3);
  return max > 0 ? ((max - Math.min(w.L1, w.L2, w.L3)) / max) * 100 : 0;
}

/** Nejmenší jmenovitý proud z řady, který není menší než požadovaný. */
export const mainBreakerFor = (requiredA: number): number | null =>
  MAIN_BREAKER_RATINGS_A.find((a) => a >= requiredA - EPS) ?? null;

/** Prvky za každým jističem, i přes kanály aktorů, které napájí. */
function devicesByBreaker(p: Project): Map<Id, Id[]> {
  const index = childrenIndex(p);
  const out = new Map<Id, Set<Id>>();
  const seen = new Set<string>();
  for (const c of Object.values(p.connections)) {
    if (c.to.kind !== 'panelDevice') continue;
    const { panelDeviceId, channel } = c.to;
    const key = `${panelDeviceId}#${channel}`;
    const pd = p.panelDevices[panelDeviceId];
    if (!pd || seen.has(key)) continue;
    seen.add(key);
    const guard = pd.kind === 'knxActuator' ? channelBreaker(p, pd, channel) : pd;
    if (!guard) continue;
    const list = out.get(guard.id) ?? new Set<Id>();
    for (const id of circuitDevices(p, { panelDeviceId, channel }, index)) list.add(id);
    out.set(guard.id, list);
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}

export function loadReport(p: Project, { itemOf }: LoadOptions): LoadReport {
  const settings = loadSettings(p);
  const panelDevices = new Set(Object.values(p.panels).map((x) => x.deviceId));
  const item = (id: Id) => itemOf(p.devices[id]?.catalogCode ?? '');

  // strom rozvaděčů; neúplný přívod se pozná podle `feeds`
  const feeds = new Map<Id, { parent: Id | null; breaker: PanelDevice | null }>();
  for (const panel of Object.values(p.panels)) {
    const t = cableTerminal(p, panel.deviceId);
    const pd = t ? p.panelDevices[t.panelDeviceId] : undefined;
    const parent = pd?.panelId ?? panel.fedFrom;
    feeds.set(panel.id, {
      parent: parent && parent !== panel.id && p.panels[parent] ? parent : null,
      breaker: pd ?? null,
    });
  }
  /** Rozvaděč a všechny nad ním; cyklus z poškozeného projektu se přeruší. */
  const chain = (panelId: Id): Id[] => {
    const out: Id[] = [];
    for (let id: Id | null = panelId; id && !out.includes(id); id = feeds.get(id)?.parent ?? null)
      out.push(id);
    return out;
  };
  const ownPhase = (pd: PanelDevice): Phase | null =>
    circuitAt(p, pd.id, 1)?.phase ??
    devicePhase(p, pd) ??
    ((pd.poles ?? 0) >= 3 ? ('3f' as const) : null);
  /** Fáze přívodu rozvaděče ve stavbě: null = všechny tři. */
  const supplies = new Map<Id, { line: LinePhase | null; known: boolean }>();
  const supplyOf = (panelId: Id): { line: LinePhase | null; known: boolean } => {
    const done = supplies.get(panelId);
    if (done) return done;
    supplies.set(panelId, { line: null, known: false });
    const { parent, breaker } = feeds.get(panelId)!;
    let out: { line: LinePhase | null; known: boolean };
    if (!parent) out = { line: null, known: true };
    else {
      const above = supplyOf(parent);
      const ph = breaker && ownPhase(breaker);
      if (above.line) out = above;
      else if (!ph) out = { line: null, known: false };
      else out = { line: ph === '3f' ? null : ph, known: above.known };
    }
    supplies.set(panelId, out);
    return out;
  };

  const feeders = new Set([...feeds.values()].flatMap((f) => (f.breaker ? [f.breaker.id] : [])));
  const behind = devicesByBreaker(p);
  const circuits: CircuitLoad[] = [];
  for (const pd of Object.values(p.panelDevices)) {
    if (!isBreaker(pd) || !p.panels[pd.panelId]) continue;
    const stored = circuitAt(p, pd.id, 1);
    const devices = (behind.get(pd.id) ?? []).filter(
      (id) => !panelDevices.has(id) && item(id)?.category !== 'switch',
    );
    const declaredW = feeders.has(pd.id) ? undefined : stored?.installedW;
    if (!devices.length && declaredW === undefined) continue;

    const loads = devices.map((id) => ({
      typed: socketLoad(p, itemOf, id),
      watts: socketLoad(p, itemOf, id)?.watts ?? devicePowerW(p, itemOf, id),
      group: (item(id)?.electrical?.circuitKind ??
        (item(id)?.led || item(id)?.category === 'luminaire' ? 'lighting' : 'fixed')) as LoadGroup,
      three: item(id)?.electrical?.phases === 3,
    }));
    const three = loads.some((l) => l.three);
    const known = loads.reduce((s, l) => s + (l.watts ?? 0), 0);
    const installedW = declaredW ?? known;
    const unknown = declaredW === undefined ? loads.filter((l) => l.watts === null).length : 0;
    const gaps = new Set<LoadGap>();
    if (unknown) gaps.add('power');
    if (
      loads.some((l) => l.typed) &&
      (declaredW === undefined || stored?.demandFactor === undefined)
    )
      gaps.add('estimate');

    const parents = chain(pd.panelId);
    const overall = parents.some((id) => p.panels[id]!.demandFactor !== undefined);
    const factor = (g: LoadGroup, typed?: number) => {
      const k = stored?.demandFactor ?? typed ?? settings.demand[g];
      if (k === undefined && !overall && installedW > 0) gaps.add('demandFactor');
      return k ?? 1;
    };
    // smíšený obvod: váha podle známých příkonů, bez nich nejvyšší součinitel
    const groups = [...new Set(loads.map((l) => l.group))];
    const demandFactor =
      known > 0
        ? loads.reduce(
            (s, l) => s + (l.watts ? l.watts * factor(l.group, l.typed?.demandFactor) : 0),
            0,
          ) / known
        : Math.max(...(groups.length ? groups : (['fixed'] as const)).map((g) => factor(g)));

    const local = ownPhase(pd) ?? (three ? ('3f' as const) : null);
    const supply = supplyOf(pd.panelId);
    const twoPhase = pd.phases?.length === 2 && !local;
    const phase = supply.line ?? local;
    if (installedW > 0) {
      if (!supply.known) gaps.add('feed');
      if (twoPhase && !supply.line) gaps.add('phaseSplit');
      else if (phase === null) gaps.add('phase');
      if (phase === '3f' && declaredW === undefined && loads.some((l) => l.watts && !l.three))
        gaps.add('phaseSplit');
    }
    const rcd = pd.rcdId ? p.panelDevices[pd.rcdId] : undefined;
    const fixed: FixedReason | null =
      three || twoPhase || local === '3f'
        ? 'multiPhase'
        : pd.locked || stored?.locked || parents.some((id) => p.panels[id]!.locked)
          ? 'locked'
          : stored && !canAutomationModify(stored)
            ? 'manual'
            : supply.line || !supply.known
              ? 'feed'
              : pd.phases || (rcd?.phases && rcd.phases.length < 3)
                ? 'devicePhases'
                : null;
    circuits.push({
      panelDeviceId: pd.id,
      panelId: pd.panelId,
      circuit: terminalLabel(p, { panelDeviceId: pd.id, channel: 1 }),
      phase,
      installedW,
      declared: declaredW !== undefined,
      unknown,
      demandFactor,
      demandW: installedW * demandFactor,
      gaps: [...gaps],
      fixed,
    });
  }
  circuits.sort(
    (a, b) => cmp(a.circuit, b.circuit) || (a.panelDeviceId < b.panelDeviceId ? -1 : 1),
  );

  // součty zdola nahoru: obvod přispěje každému rozvaděči nad sebou s jeho soudobostí
  const { powerFactor } = cableSizingSettings(p);
  const node = (
    fields: Pick<PanelLoad, 'panelId' | 'parentId' | 'label' | 'demandFactor'>,
  ): PanelLoad => ({
    ...fields,
    installedW: 0,
    demandW: 0,
    installed: zero(),
    demand: zero(),
    unassignedW: 0,
    imbalancePct: 0,
    currentA: null,
  });
  const building = node({ panelId: null, parentId: null, label: '', demandFactor: null });
  const byPanel = new Map(
    Object.values(p.panels).map((x) => [
      x.id,
      node({
        panelId: x.id,
        parentId: feeds.get(x.id)!.parent,
        label: x.label,
        demandFactor: x.demandFactor ?? null,
      }),
    ]),
  );
  const put = (n: PanelLoad, c: CircuitLoad, demandW: number) => {
    n.installedW += c.installedW;
    n.demandW += demandW;
    if (c.phase === null) n.unassignedW += demandW;
    for (const k of c.phase === '3f' ? LINE_PHASES : c.phase ? [c.phase] : []) {
      const share = c.phase === '3f' ? 3 : 1;
      n.installed[k] += c.installedW / share;
      n.demand[k] += demandW / share;
    }
  };
  for (const c of circuits) {
    let w = c.demandW;
    for (const id of chain(c.panelId)) {
      const n = byPanel.get(id)!;
      w *= n.demandFactor ?? 1;
      put(n, c, w);
    }
    put(building, c, w);
  }
  const amps = (w: number, cos: number) => w / (p.voltageV * cos);
  const panels = [...byPanel.values()].sort((a, b) => cmp(a.label, b.label));
  for (const n of [building, ...panels]) {
    n.imbalancePct = imbalancePct(n.demand);
    if (powerFactor !== null)
      n.currentA = {
        L1: amps(n.demand.L1, powerFactor),
        L2: amps(n.demand.L2, powerFactor),
        L3: amps(n.demand.L3, powerFactor),
      };
  }

  const unconnected = Object.values(p.devices)
    .filter((d) => {
      const it = item(d.id);
      return isPowered(it) && it?.category !== 'switch' && !traceToPanel(p, d.id).terminal;
    })
    .map((d) => d.id);

  const gaps = new Set(circuits.flatMap((c) => c.gaps));
  if (unconnected.length) gaps.add('unconnected');
  if (powerFactor === null) gaps.add('powerFactor');
  const peakW = Math.max(...LINE_PHASES.map((k) => building.demand[k]));
  const loadA = powerFactor === null || !circuits.length ? null : amps(peakW, powerFactor);
  const requiredA = loadA === null ? null : loadA * (1 + (settings.reservePct ?? 0) / 100);
  const recommendedA = requiredA ? mainBreakerFor(requiredA) : null;
  const current = p.mainBreakerA;
  // co výsledek jen zvyšuje, překročení nevyvrátí; soudobost naopak nevyvrátí vyhovění
  const blocks = (list: LoadGap[]) => list.some((g) => gaps.has(g));
  const over =
    current !== null &&
    amps(peakW, powerFactor ?? 1) > current + EPS &&
    !blocks(['demandFactor', 'estimate', 'phaseSplit', 'feed']);
  const ok =
    current !== null &&
    loadA !== null &&
    loadA <= current + EPS &&
    !blocks(['power', 'estimate', 'unconnected', 'phase', 'phaseSplit', 'feed']);
  return {
    settings,
    building,
    panels,
    circuits,
    unconnected,
    main: {
      currentA: current,
      powerFactor,
      loadA,
      requiredA,
      recommendedA,
      aboveSeries: !!requiredA && recommendedA === null,
      status: over ? 'over' : ok ? 'ok' : 'unknown',
      gaps: [...gaps],
    },
  };
}

// ---------------------------------------------------------------- vyvážení

export interface PhaseChange {
  panelDeviceId: Id;
  circuit: string;
  demandW: number;
  from: LinePhase | null;
  to: LinePhase;
}
export interface PhaseBalance {
  commands: Command[];
  changes: PhaseChange[];
  /** Obvody, na které návrh nesmí nebo nemůže sáhnout. */
  fixed: CircuitLoad[];
  before: LoadReport;
  after: LoadReport;
  preview: Project;
}

/** Podíl rozvaděče na hodnocení: rozhoduje celá stavba, podružný rozvaděč rozlišuje shody. */
const PANEL_WEIGHT = 0.01;
/** Přesun musí zlepšit součet čtverců aspoň o tento díl (jinak nestojí za přepojení). */
const MIN_GAIN = 1e-4;
/** O kolik musí být nové rozdělení lepší, aby nahradilo úpravu současného. */
const REBUILD_GAIN = 0.99;

/**
 * Návrh vyvážení fází. Přesouvá jen jednofázové obvody, které smí měnit automatika a jejichž
 * fázi neurčuje přístroj, chránič ani přívod. Hledá co nejméně přesunů ze současného stavu;
 * celé přerozdělení použije, jen když je zřetelně lepší. Příkazy se spouští jako automatika.
 */
export function proposePhaseBalance(
  p: Project,
  opts: LoadOptions & { ids: IdGenerator },
): PhaseBalance {
  const before = loadReport(p, opts);
  const free = before.circuits.filter((c) => c.fixed === null);
  const parent = new Map(before.panels.map((n) => [n.panelId!, n]));

  interface Node {
    weight: number;
    load: PhaseWatts;
  }
  const root: Node = { weight: 1, load: zero() };
  const nodes = new Map<Id, Node>(
    before.panels.map((n) => [n.panelId!, { weight: PANEL_WEIGHT, load: zero() }]),
  );
  /** Příspěvek obvodu ke každému rozvaděči nad ním a k celé stavbě. */
  const shares = new Map<Id, { node: Node; watts: number }[]>();
  for (const c of before.circuits) {
    const list: { node: Node; watts: number }[] = [];
    let w = c.demandW;
    const seen = new Set<Id>();
    for (let id: Id | null = c.panelId; id && !seen.has(id); id = parent.get(id)!.parentId) {
      seen.add(id);
      w *= parent.get(id)!.demandFactor ?? 1;
      list.push({ node: nodes.get(id)!, watts: w });
    }
    list.push({ node: root, watts: w });
    shares.set(c.panelDeviceId, list);
  }
  const put = (id: Id, phase: LinePhase, sign: 1 | -1) => {
    for (const s of shares.get(id)!) s.node.load[phase] += sign * s.watts;
  };
  for (const c of before.circuits) {
    if (!c.fixed || !c.phase) continue;
    for (const s of shares.get(c.panelDeviceId)!)
      for (const k of c.phase === '3f' ? LINE_PHASES : [c.phase])
        s.node.load[k] += s.watts / (c.phase === '3f' ? 3 : 1);
  }
  /** Změna součtu čtverců při přesunu obvodu; záporná = zlepšení. */
  const delta = (id: Id, a: LinePhase, b: LinePhase) =>
    shares
      .get(id)!
      .reduce(
        (sum, { node, watts }) =>
          sum + 2 * node.weight * watts * (node.load[b] - node.load[a] + watts),
        0,
      );
  const watts = (id: Id) => shares.get(id)!.at(-1)!.watts;
  const heavy = [...free].sort((a, b) => watts(b.panelDeviceId) - watts(a.panelDeviceId));
  const peak = () => Math.max(...LINE_PHASES.map((k) => root.load[k]));
  const minGain = MIN_GAIN * before.building.demandW ** 2 + EPS;

  const solve = (keep: boolean) => {
    const at = new Map<Id, LinePhase>();
    const count = zero();
    const move = (id: Id, to: LinePhase) => {
      const from = at.get(id);
      if (from) {
        put(id, from, -1);
        count[from] -= 1;
      }
      put(id, to, 1);
      count[to] += 1;
      at.set(id, to);
    };
    if (keep) for (const c of free) if (isLine(c.phase)) move(c.panelDeviceId, c.phase);
    for (const { panelDeviceId: id } of heavy) {
      if (at.has(id)) continue;
      const own = nodes.get(p.panelDevices[id]!.panelId)!;
      const [best] = [...LINE_PHASES].sort((a, b) => {
        const d = root.load[a] - root.load[b];
        if (Math.abs(d) > EPS) return d;
        const e = own.load[a] - own.load[b];
        return Math.abs(e) > EPS ? e : count[a] - count[b];
      });
      move(id, best!);
    }
    // přesuny a výměny dvojic, dokud pomáhají; každý krok snižuje součet čtverců
    for (;;) {
      let best = { gain: minGain, moves: [] as [Id, LinePhase][] };
      for (const [i, x] of heavy.entries()) {
        const a = x.panelDeviceId;
        const from = at.get(a)!;
        if (watts(a) <= EPS) continue;
        for (const to of LINE_PHASES) {
          if (to === from) continue;
          const first = delta(a, from, to);
          if (-first > best.gain) best = { gain: -first, moves: [[a, to]] };
          put(a, from, -1);
          put(a, to, 1);
          for (const y of heavy.slice(i + 1)) {
            const b = y.panelDeviceId;
            if (at.get(b) !== to || watts(b) <= EPS) continue;
            const gain = -(first + delta(b, to, from));
            // výměna je dvojí přepojení, proto musí pomoct dvakrát víc
            if (gain - minGain > best.gain)
              best = {
                gain,
                moves: [
                  [a, to],
                  [b, from],
                ],
              };
          }
          put(a, to, -1);
          put(a, from, 1);
        }
      }
      if (!best.moves.length) break;
      for (const [id, to] of best.moves) move(id, to);
    }
    const result = { at, peak: peak() };
    for (const [id, phase] of at) put(id, phase, -1);
    return result;
  };
  const kept = solve(true);
  const rebuilt = solve(false);
  const { at } = rebuilt.peak < kept.peak * REBUILD_GAIN ? rebuilt : kept;

  const changes: PhaseChange[] = [];
  const commands: Command[] = [];
  let preview = p;
  for (const c of free) {
    const to = at.get(c.panelDeviceId)!;
    if (to === c.phase) continue;
    const command = setCircuitPhase({ panelDeviceId: c.panelDeviceId, phase: to });
    preview = execute(preview, command, { ids: opts.ids, actor: 'automation' }).state;
    commands.push(command);
    changes.push({
      panelDeviceId: c.panelDeviceId,
      circuit: c.circuit,
      demandW: c.demandW,
      from: isLine(c.phase) ? c.phase : null,
      to,
    });
  }
  return {
    commands,
    changes,
    fixed: before.circuits.filter((c) => c.fixed !== null),
    before,
    after: changes.length ? loadReport(preview, opts) : before,
    preview,
  };
}

// ---------------------------------------------------------------- příkazy

/** Soudobost podle druhu spotřeby, rezerva jističe a zdroj; zadané klíče nahradí celou hodnotu. */
export const setLoadSettings = defineCommand<LoadSettingsPatch>(
  'project.setLoads',
  (d, changes, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Soudobost zadává uživatel.');
    const next = loadSettingsSchema.parse({ ...DEFAULT_LOAD_SETTINGS, ...d.loads, ...changes });
    if (LOAD_GROUPS.every((g) => next.demand[g] === undefined) && !next.reservePct && !next.source)
      delete d.loads;
    else d.loads = next as LoadSettings;
  },
  loadSettingsPatch,
);

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');

/** Příkon a soudobost obvodu zadané uživatelem; null hodnotu zruší. */
export const setCircuitLoad = defineCommand<{
  panelDeviceId: Id;
  installedW?: number | null | undefined;
  demandFactor?: number | null | undefined;
}>(
  'circuit.setLoad',
  (d, { panelDeviceId, installedW, demandFactor }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Příkon obvodu zadává uživatel.');
    const pd = d.panelDevices[panelDeviceId];
    if (!pd) throw new CommandError(`Přístroj ${panelDeviceId} neexistuje.`);
    if (!isBreaker(pd as PanelDevice))
      throw new CommandError(`${pd.label}: příkon se zadává u jističe.`);
    let circuit = Object.values(d.circuits).find(
      (c) => c.panelDeviceId === panelDeviceId && c.channel === 1,
    );
    if (pd.locked || circuit?.locked) throw new CommandError(`${pd.label} je zamčený.`);
    if (!circuit) {
      if (installedW == null && demandFactor == null) return;
      const cid = ctx.ids.next();
      // fázi uživatel nevolil, návrh zapojení ji smí doplnit
      d.circuits[cid] = {
        id: cid,
        origin: 'auto',
        locked: false,
        panelDeviceId,
        channel: 1,
        phase: null,
      };
      circuit = d.circuits[cid]!;
    }
    if (installedW === null) delete circuit.installedW;
    else if (installedW !== undefined) circuit.installedW = installedW;
    if (demandFactor === null) delete circuit.demandFactor;
    else if (demandFactor !== undefined) circuit.demandFactor = demandFactor;
  },
  z.strictObject({
    panelDeviceId: id,
    installedW: z.number().nonnegative().nullable().optional(),
    demandFactor: demandFactorSchema.nullable().optional(),
  }),
);

/** Soudobost mezi obvody rozvaděče; null = nezadaná. */
export const setPanelDemandFactor = defineCommand<{ panelId: Id; demandFactor: number | null }>(
  'panel.setDemandFactor',
  (d, { panelId, demandFactor }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Soudobost zadává uživatel.');
    const panel = d.panels[panelId];
    if (!panel) throw new CommandError(`Rozvaděč ${panelId} neexistuje.`);
    if (panel.locked) throw new CommandError(`${panel.label} je zamčený.`);
    if (demandFactor === null) delete panel.demandFactor;
    else panel.demandFactor = demandFactor;
  },
  z.strictObject({ panelId: id, demandFactor: demandFactorSchema.nullable() }),
);
