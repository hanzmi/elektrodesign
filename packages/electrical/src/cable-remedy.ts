import {
  type Command,
  type Id,
  type IdGenerator,
  type PanelDevice,
  type Project,
  canAutomationModify,
  connectionOfDevice,
  execute,
} from '@ed/core';
import type { RulesProfile } from '@ed/rules';
import { cableOf, setAutoRoute, setCableType } from './cable-commands';
import {
  type CableSizingRow,
  cableGuard,
  cableMake,
  cableSizing,
  cableSizingSettings,
} from './cable-sizing';
import { updatePanelDevice } from './connection-commands';
import { type ItemOf, conductorSectionMm2 } from './led';
import { MAIN_BREAKER_RATINGS_A } from './load-balance';
import { isOurs } from './protection-proposal';
import type { CableRow } from './routing/table';

/**
 * Náprava přetížených kabelů: pro každý obvod s kabelem mimo meze porovná větší průřez, menší
 * jistič a rozdělení svazku do více tras. Uživatel vybere, vše se použije naráz.
 *
 * Každá možnost se ověřuje celým výpočtem `cableSizing`, nic se neodhaduje. Ruční a zamčené kabely,
 * ruční, zamčené a importované přístroje a přístroje s vybraným výrobkem zůstanou. LED na malé
 * napětí sem nepatří, má vlastní výpočet.
 */

export type RemedyKind = 'section' | 'breaker' | 'split';
export const REMEDY_KINDS: readonly RemedyKind[] = ['section', 'breaker', 'split'];

/** Proč možnost nejde použít. */
export type RemedyReason =
  /** Příkon je vyšší než jistič: pomůže jen vyšší jistič nebo rozdělení obvodu. */
  | 'overloaded'
  /** Kabely upravil nebo zamkl uživatel. */
  | 'cableKept'
  /** Tabulka nemá průřez, který by stačil. */
  | 'noSection'
  /** Kabel nemá v modelu jistič s hodnotou. */
  | 'noBreaker'
  /** Přístroj zadal, zamkl nebo vybral uživatel, nebo je z importu. */
  | 'breakerKept'
  /** Žádná nižší hodnota z řady nestačí na příkon nebo na úbytek. */
  | 'noRating'
  /** Kabel nevede ve svazku. */
  | 'notBundled'
  /** Kabel nevyhoví, ani kdyby vedl sám. */
  | 'notEnough';

export interface RemedyCable {
  deviceId: Id;
  /** Označení kabelu. */
  id: string;
  cableType: string | null;
  izA: number | null;
  /** Kolik silových kabelů vede v rozhodujícím úseku. */
  circuits: number | null;
  dropPct: number | null;
  maxDropPct: number | null;
  overLoad: boolean;
  overDrop: boolean;
  /** Kabel určil uživatel, návrh ho nezmění. */
  kept: boolean;
}

export interface CableRemedy {
  /** Jistič, nebo označení obvodu bez jističe. */
  key: string;
  circuit: string;
  kind: 'mains' | 'feeder';
  breakerId: Id | null;
  inA: number | null;
  cables: RemedyCable[];
  section: {
    changes: { deviceId: Id; id: string; from: string; to: string }[];
    /** Kolik kabelů obvodu zůstane mimo meze. */
    left: number;
    reason: RemedyReason | null;
  };
  breaker: {
    toA: number | null;
    /** Příkon některého prvku neznáme, je potřeba ověřit, že nižší jistič stačí. */
    loadUnknown: boolean;
    reason: RemedyReason | null;
  };
  /** Kolik silových kabelů smí být nejvýš spolu v jedné trase. */
  split: { maxCircuits: number | null; reason: RemedyReason | null };
}

export interface RemedyOptions {
  itemOf: ItemOf;
  profile: RulesProfile;
}

/** Stav projektu s jeho kabely a tím, co na nich jde napravit. */
export interface RemedyState {
  project: Project;
  cables: readonly CableRow[];
  remedies: CableRemedy[];
  /** Kabely mimo meze včetně LED. */
  over: number;
  /** Z toho LED na malé napětí, která se řeší u pásku. */
  overLed: number;
}

const EPS = 1e-9;
const isOver = (r: CableSizingRow) => r.load.status === 'over' || r.drop.status === 'over';
const above = (a: number | null, b: number | null) => a !== null && b !== null && a > b + EPS;

/** Označení kabelu s jiným průřezem (`CYKY-J 3×2,5` → `CYKY-J 3×4`); null = označení neznáme. */
export function withSection(cableType: string | null, sectionMm2: number): string | null {
  if (!cableType || conductorSectionMm2(cableType) === null) return null;
  return cableType.replace(
    /(\d\s*[x×G]\s*)(\d+(?:[.,]\d+)?)((?:\s*mm2|\s*mm²)?\s*)$/i,
    (_, head: string, old: string, unit: string) =>
      head + String(sectionMm2).replace('.', old.includes('.') ? '.' : ',') + unit,
  );
}

const typed = (cables: readonly CableRow[], types: ReadonlyMap<Id, string>): readonly CableRow[] =>
  types.size
    ? cables.map((c) =>
        c.kind === 'power' && types.has(c.deviceId)
          ? { ...c, cableType: types.get(c.deviceId)! }
          : c,
      )
    : cables;

interface Group {
  key: string;
  guard: PanelDevice | null;
  /** Všechny silové kabely za jističem, i ty v mezích. */
  rows: CableSizingRow[];
  bad: CableSizingRow[];
}

export function remedyState(
  project: Project,
  cables: readonly CableRow[],
  opts: RemedyOptions,
): RemedyState {
  const sized = (p: Project, types: ReadonlyMap<Id, string> = new Map()) =>
    cableSizing(p, { ...opts, cables: typed(cables, types) }).rows;
  const base = sized(project);
  const over = base.filter(isOver);
  const mains = base.filter((r) => r.kind !== 'led');
  const groups = new Map<string, Group>();
  const keyOf = new Map<Id, string>();
  for (const r of mains) {
    const guard = cableGuard(project, r.deviceId);
    const key = guard?.id ?? 'circuit:' + r.circuit;
    keyOf.set(r.deviceId, key);
    const g = groups.get(key) ?? { key, guard, rows: [], bad: [] };
    g.rows.push(r);
    if (isOver(r)) g.bad.push(r);
    groups.set(key, g);
  }
  const open = [...groups.values()].filter((g) => g.bad.length);
  const first = new Map(base.map((r) => [r.deviceId, r]));

  /** Úbytek mimo mez při dnešních přívodech rozvaděčů: ty jsou samostatný řádek návrhu. */
  const dropOver = (r: CableSizingRow) => {
    const { totalPct, feederPct, maxPct } = r.drop;
    const feeder = first.get(r.deviceId)?.drop.feederPct ?? null;
    return totalPct === null || feederPct === null || feeder === null
      ? r.drop.status === 'over'
      : above(totalPct - feederPct + feeder, maxPct);
  };
  const loadOver = (r: CableSizingRow) =>
    above(r.inA, r.load.izA) || above(r.ibA, r.load.izA) || above(r.ibA, r.inA);
  const kept = (id: Id) => {
    const c = cableOf(project, id, 'power');
    return !!c && !canAutomationModify(c);
  };

  // ---------------------------------------------------------------- větší průřez
  const { ampacity } = cableSizingSettings(project);
  const larger = (r: CableSizingRow): string | null => {
    if (kept(r.deviceId) || r.sectionMm2 === null) return null;
    const make = cableMake(r.cableType);
    const next = ampacity
      .filter(
        (a) =>
          a.material === make?.material &&
          a.insulation === make.insulation &&
          a.loadedCores === (r.phases === 3 ? 3 : 2) &&
          a.sectionMm2 > r.sectionMm2!,
      )
      .reduce((m, a) => Math.min(m, a.sectionMm2), Infinity);
    return Number.isFinite(next) ? withSection(r.cableType, next) : null;
  };
  /** Kabely od prvku k jističi, které patří do stejného obvodu. */
  const pathOf = (id: Id, key: string) => {
    const out: Id[] = [];
    const seen = new Set<Id>();
    for (let at: Id | null = id; at && !seen.has(at);) {
      seen.add(at);
      if (keyOf.get(at) === key) out.push(at);
      const to: ReturnType<typeof connectionOfDevice> = connectionOfDevice(project, at);
      at = to?.to.kind === 'device' ? to.to.deviceId : null;
    }
    return out;
  };
  const types = new Map<Id, string>();
  /** Kabely, kterým větší průřez nepomůže. */
  const hopeless = new Set<Id>();
  let running = new Set(open);
  while (running.size) {
    const now = new Map(sized(project, types).map((r) => [r.deviceId, r]));
    const again = new Set<Group>();
    for (const g of running) {
      const raise = new Map<Id, string>();
      let reset = false;
      for (const { deviceId: id } of g.rows) {
        const r = now.get(id)!;
        if (hopeless.has(id)) continue;
        // průřez, pro který tabulka nemá hodnotu, se přeskočí
        const blank = types.has(id) && r.load.missing.includes('ampacity');
        const byLoad = loadOver(r) || blank;
        const byDrop = !byLoad && dropOver(r);
        if (!byLoad && !byDrop) continue;
        const steps = new Map<Id, string>();
        if (byLoad && !above(r.ibA, r.inA)) {
          const to = larger(r);
          if (to) steps.set(id, to);
        } else if (byDrop) {
          // nejdřív nejtenčí kabely cesty, které jde zvětšit
          const path = pathOf(id, g.key)
            .map((x) => now.get(x)!)
            .map((x) => ({ x, to: larger(x) }))
            .filter((x) => x.to !== null);
          const min = Math.min(...path.map(({ x }) => x.sectionMm2!));
          for (const { x, to } of path) if (x.sectionMm2 === min) steps.set(x.deviceId, to!);
        }
        if (!steps.size) {
          hopeless.add(id);
          reset = true;
        }
        for (const [k, v] of steps) raise.set(k, v);
      }
      // zbytečně zvětšené kabely se vrátí a obvod se spočítá znovu bez kabelu, kterému to nepomůže
      if (reset) for (const r of g.rows) types.delete(r.deviceId);
      else for (const [k, v] of raise) types.set(k, v);
      if (reset || raise.size) again.add(g);
    }
    running = again;
  }

  // ---------------------------------------------------------------- menší jistič
  const ratings = new Map<string, number>();
  const breakerReason = new Map<string, RemedyReason>();
  const lower = (a: number) => MAIN_BREAKER_RATINGS_A.filter((x) => x < a - EPS).at(-1) ?? null;
  for (const g of open) {
    const inA = g.guard?.ratedCurrentA ?? null;
    if (!g.guard || inA === null || (g.guard.kind !== 'breaker' && g.guard.kind !== 'rcbo'))
      breakerReason.set(g.key, 'noBreaker');
    else if (!isOurs(g.guard)) breakerReason.set(g.key, 'breakerKept');
    else if (g.rows.some((r) => above(r.ibA, r.inA))) breakerReason.set(g.key, 'overloaded');
    else {
      const next = lower(inA);
      if (next === null) breakerReason.set(g.key, 'noRating');
      else ratings.set(g.key, next);
    }
  }
  for (let left = open.filter((g) => ratings.has(g.key)); left.length;) {
    const panelDevices = { ...project.panelDevices };
    for (const g of open) {
      const to = ratings.get(g.key);
      if (to !== undefined) panelDevices[g.guard!.id] = { ...g.guard!, ratedCurrentA: to };
    }
    const now = new Map(sized({ ...project, panelDevices }).map((r) => [r.deviceId, r]));
    left = left.filter((g) => {
      const rows = g.rows.map((r) => now.get(r.deviceId)!);
      if (!rows.some((r) => loadOver(r) || dropOver(r))) return false;
      const next = rows.some((r) => above(r.ibA, r.inA)) ? null : lower(ratings.get(g.key)!);
      if (next !== null) ratings.set(g.key, next);
      else {
        ratings.delete(g.key);
        breakerReason.set(g.key, 'noRating');
      }
      return next !== null;
    });
  }

  // ---------------------------------------------------------------- rozdělení svazku
  const { grouping } = cableSizingSettings(project);
  const splitOf = (g: Group): CableRemedy['split'] => {
    const none = (reason: RemedyReason) => ({ maxCircuits: null, reason });
    if (g.bad.some((r) => above(r.ibA, r.inA))) return none('overloaded');
    const heavy = g.bad.filter(loadOver);
    if (!heavy.some((r) => (r.load.circuits ?? 1) > 1)) return none('notBundled');
    if (g.bad.some((r) => !loadOver(r))) return none('notEnough');
    const most = (r: CableSizingRow) => {
      const alone = r.load.tableA! * r.load.temperatureFactor!;
      const need = Math.max(r.inA ?? 0, r.ibA ?? 0);
      const fits = grouping.filter((x) => x.circuits > 1 && alone * x.factor >= need - EPS);
      return alone < need - EPS ? 0 : Math.max(1, ...fits.map((x) => x.circuits));
    };
    const maxCircuits = Math.min(...heavy.map(most));
    return maxCircuits ? { maxCircuits, reason: null } : none('notEnough');
  };

  const remedies = open.map((g): CableRemedy => {
    const changes = g.rows
      .filter((r) => types.has(r.deviceId))
      .map((r) => ({
        deviceId: r.deviceId,
        id: r.id,
        from: r.cableType!,
        to: types.get(r.deviceId)!,
      }));
    const left = g.bad.filter((r) => hopeless.has(r.deviceId));
    return {
      key: g.key,
      circuit: [...new Set(g.bad.map((r) => r.circuit))].join(', '),
      kind: g.rows.some((r) => r.kind === 'feeder') ? 'feeder' : 'mains',
      breakerId: g.guard?.id ?? null,
      inA: g.guard?.ratedCurrentA ?? null,
      cables: g.bad.map((r) => ({
        deviceId: r.deviceId,
        id: r.id,
        cableType: r.cableType,
        izA: r.load.izA,
        circuits: r.load.circuits,
        dropPct: r.drop.totalPct,
        maxDropPct: r.drop.maxPct,
        overLoad: r.load.status === 'over',
        overDrop: r.drop.status === 'over',
        kept: kept(r.deviceId),
      })),
      section: {
        changes,
        left: left.length,
        reason: changes.length
          ? null
          : left.some((r) => above(r.ibA, r.inA))
            ? 'overloaded'
            : left.every((r) => pathOf(r.deviceId, g.key).every(kept))
              ? 'cableKept'
              : 'noSection',
      },
      breaker: {
        toA: ratings.get(g.key) ?? null,
        loadUnknown: g.rows.some((r) => r.basis !== 'power'),
        reason: breakerReason.get(g.key) ?? null,
      },
      split: splitOf(g),
    };
  });
  remedies.sort(
    (a, b) =>
      a.circuit.localeCompare(b.circuit, 'cs', { numeric: true }) || (a.key < b.key ? -1 : 1),
  );
  return {
    project,
    cables,
    remedies,
    over: over.length,
    overLed: over.filter((r) => r.kind === 'led').length,
  };
}

/** Jde možnost u obvodu vybrat? */
export const remedyAvailable = (r: CableRemedy, kind: RemedyKind) => r[kind].reason === null;

/** Projekt s vypnutými společnými koridory: nad ním se počítají trasy pro rozdělení svazků. */
export function withoutSharedCorridors(project: Project, ids: IdGenerator) {
  const command = setAutoRoute({ sharedCorridors: false });
  return { command, project: execute(project, command, { ids, actor: 'user' }).state };
}

export interface SeparatedRoutes {
  state: RemedyState;
  /** Příkaz nastavení (provede ho uživatel) a po něm příkazy návrhu tras. */
  setting: Command;
  commands: readonly Command[];
}

/** Obvody, kterým nové trasy samy pomohly. */
export const solvedBySplit = (today: RemedyState, apart: RemedyState): Set<string> => {
  const still = new Set(apart.remedies.map((r) => r.key));
  return new Set(today.remedies.flatMap((r) => (still.has(r.key) ? [] : [r.key])));
};

export type RemedyChange =
  | { kind: 'section'; deviceId: Id; id: string; from: string; to: string }
  | { kind: 'breaker'; panelDeviceId: Id; circuit: string; fromA: number; toA: number };

export interface CableRemedyPlan {
  commands: Command[];
  /** Příkazy, které mění nastavení uživatele (`batchContext`). */
  manualCommands: Command[];
  preview: Project;
  changes: RemedyChange[];
  split: boolean;
  /** Kabely mimo meze před a po, včetně LED. */
  before: number;
  after: RemedyState;
}

/** Vybrané nápravy jako jedna dávka příkazů; výsledek je spočítaný znovu nad celým projektem. */
export function proposeCableRemedy(
  today: RemedyState,
  choices: ReadonlyMap<string, RemedyKind>,
  opts: RemedyOptions & { ids: IdGenerator },
  separated: SeparatedRoutes | null = null,
): CableRemedyPlan {
  const chosen = (k: RemedyKind) =>
    today.remedies.filter((r) => choices.get(r.key) === k && remedyAvailable(r, k));
  const split = !!separated && chosen('split').length > 0;
  const base = split ? separated.state : today;
  const manualCommands = split ? [separated.setting] : [];
  const commands: Command[] = split ? [separated.setting, ...separated.commands] : [];
  const changes: RemedyChange[] = [];
  const types = new Map<Id, string>();
  const ctx = { ids: opts.ids, actor: 'automation' as const };
  let preview = base.project;
  const run = (c: Command) => {
    preview = execute(preview, c, ctx).state;
    commands.push(c);
  };
  // po rozdělení tras může stačit menší změna, nebo žádná
  for (const r of base.remedies) {
    const kind = choices.get(r.key);
    if (kind === 'section' && remedyAvailable(r, kind))
      for (const c of r.section.changes) {
        run(setCableType({ deviceId: c.deviceId, kind: 'power', cableType: c.to }));
        types.set(c.deviceId, c.to);
        changes.push({ kind, ...c });
      }
    if (kind === 'breaker' && r.breaker.toA !== null && r.breakerId && r.inA !== null) {
      run(updatePanelDevice({ id: r.breakerId, ratedCurrentA: r.breaker.toA }));
      changes.push({
        kind,
        panelDeviceId: r.breakerId,
        circuit: r.circuit,
        fromA: r.inA,
        toA: r.breaker.toA,
      });
    }
  }
  const after =
    preview === today.project ? today : remedyState(preview, typed(base.cables, types), opts);
  return { commands, manualCommands, preview, changes, split, before: today.over, after };
}
