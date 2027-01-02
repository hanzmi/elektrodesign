import { CommandError } from './command';
import type { Id } from './ids';
import { type MergeConflict, mergeProjects, same } from './merge';
import { type Project, createProject } from './model';

/**
 * Sdílená stavba má tři části s vlastními právy a vlastním klíčem: výkres a návrh, záznamy ze
 * stavby, peníze a smlouvy. Kdo na část nemá právo, nedostane ani její klíč.
 */
export const SHARE_PARTS = ['plan', 'records', 'money'] as const;
export type SharePart = (typeof SHARE_PARTS)[number];
export type Access = 'none' | 'read' | 'write';
export interface AccessRights extends Record<SharePart, Access> {
  /** Správce vidí a upravuje vše, zve lidi a mění jejich práva. */
  admin: boolean;
}

/** Nové pole projektu sem musí přibýt, jinak neprojde typová kontrola. */
export const PART_OF: Record<Exclude<keyof Project, 'id' | 'schemaVersion'>, SharePart> = {
  name: 'plan',
  rulesProfile: 'plan',
  network: 'plan',
  voltageV: 'plan',
  mainBreakerA: 'plan',
  floors: 'plan',
  floorOrder: 'plan',
  wallNodes: 'plan',
  walls: 'plan',
  openings: 'plan',
  rooms: 'plan',
  devices: 'plan',
  assemblies: 'plan',
  panels: 'plan',
  panelDevices: 'plan',
  connections: 'plan',
  controlLinks: 'plan',
  circuitLabels: 'plan',
  installMode: 'plan',
  rulesOverrides: 'plan',
  groupAddressScheme: 'plan',
  knxScheme: 'plan',
  circuits: 'plan',
  busLines: 'plan',
  busMembers: 'plan',
  groupAddresses: 'plan',
  routes: 'plan',
  routeNodes: 'plan',
  routeEdges: 'plan',
  cables: 'plan',
  racks: 'plan',
  rackDevices: 'plan',
  portLinks: 'plan',
  rackLinks: 'plan',
  vlans: 'plan',
  netAddresses: 'plan',
  alarmUnits: 'plan',
  alarmPartitions: 'plan',
  alarmZones: 'plan',
  alarmLinks: 'plan',
  knxFunctions: 'plan',
  photometries: 'plan',
  lowVoltage: 'plan',
  cableReserves: 'plan',
  autoRoute: 'plan',
  ledMaxDropPct: 'plan',
  stripSpecs: 'plan',
  masonrySpecs: 'plan',
  cableSizing: 'plan',
  loads: 'plan',
  protection: 'plan',
  protectionDefaults: 'plan',
  routingWeights: 'plan',
  catalogItems: 'plan',
  placementDefaults: 'plan',
  importProfiles: 'plan',
  equipment: 'plan',
  protectionZones: 'plan',
  passages: 'plan',
  units: 'plan',
  serviceSettings: 'plan',
  heat: 'plan',
  energy: 'plan',
  earthing: 'plan',
  earthwork: 'plan',
  pipework: 'plan',
  radon: 'plan',
  ifcModel: 'plan',
  visual: 'plan',
  buildPlan: 'plan',
  plot: 'plan',
  georef: 'plan',
  drawings: 'plan',
  foundation: 'plan',
  roofs: 'plan',
  constructions: 'plan',
  stairs: 'plan',
  diary: 'records',
  site: 'records',
  inspections: 'records',
  siteStages: 'records',
  defects: 'records',
  care: 'records',
  meters: 'records',
  contacts: 'records',
  offers: 'money',
  costSettings: 'money',
  costItems: 'money',
  costStatuses: 'money',
  procurement: 'money',
  siteCosts: 'money',
  tenders: 'money',
  contracts: 'money',
  invoices: 'money',
  materialPricesCzk: 'money',
  priceInfo: 'money',
};
const FIELDS = Object.keys(PART_OF) as (keyof typeof PART_OF)[];

/** Částky a odkazy na doklady, které leží uvnitř výkresu a záznamů, ale patří k penězům. */
type Link = number | string | string[] | null;
export type MoneyLinks = Record<string, Link>;
export interface PartData {
  /** Platná stavba, ve které je vyplněná jen tato část. */
  project: Project;
  /** Jen u peněz; prázdné odkazy se neukládají. */
  links: MoneyLinks;
}

/** Projde každé místo, kde ve výkresu nebo záznamech leží údaj o penězích, a dosadí `value`. */
function throughLinks(p: Project, value: (key: string, now: Link) => Link): Partial<Project> {
  const out: Partial<Project> = {};
  if (p.siteStages)
    out.siteStages = p.siteStages.map((s) => ({
      ...s,
      budgetCents: value(`budget/${s.id}`, s.budgetCents) as number | null,
    }));
  if (p.defects)
    out.defects = p.defects.map((d) => ({
      ...d,
      contractId: value(`contract/${d.id}`, d.contractId) as Id | null,
    }));
  if (p.diary)
    out.diary = p.diary.map(({ goods, ...e }) => {
      const bills = value(`bills/${e.id}`, e.invoiceIds.length ? e.invoiceIds : null);
      return {
        ...e,
        invoiceIds: (bills ?? []) as Id[],
        ...(goods && {
          goods: goods.map(({ invoiceId, ...g }) => {
            const bill = value(`bill/${e.id}/${g.id}`, invoiceId ?? null) as Id | null;
            return { ...g, ...(bill && { invoiceId: bill }) };
          }),
        }),
      };
    });
  if (p.energy?.year) {
    const { investKc, yearlyKc, ...year } = p.energy.year;
    const invest = value('pv/invest', investKc ?? null) as number | null;
    const yearly = value('pv/yearly', yearlyKc ?? null) as number | null;
    out.energy = {
      ...p.energy,
      year: {
        ...year,
        ...(invest !== null && { investKc: invest }),
        ...(yearly !== null && { yearlyKc: yearly }),
      },
    };
  }
  return out;
}
/** Všechna taková místa ve stavbě, i ta prázdná. */
function allLinks(p: Project): MoneyLinks {
  const out: MoneyLinks = {};
  throughLinks(p, (key, now) => (out[key] = now));
  return out;
}

export function emptyPart(projectId: Id): PartData {
  const blank = createProject({ name: '' }, { next: () => projectId });
  return { project: blank, links: {} };
}
export function splitPart(p: Project, part: SharePart): PartData {
  const out = emptyPart(p.id);
  const target = out.project as unknown as Record<string, unknown>;
  const bare = part === 'money' ? p : { ...p, ...throughLinks(p, () => null) };
  for (const field of FIELDS)
    if (PART_OF[field] === part && bare[field] !== undefined) target[field] = bare[field];
  if (part === 'money')
    out.links = Object.fromEntries(Object.entries(allLinks(p)).filter(([, v]) => v !== null));
  return out;
}
/** Složí stavbu z částí, které má uživatel k dispozici. Odkazy na smazané prvky vynechá. */
export function joinParts(
  parts: { plan: PartData } & Partial<Record<SharePart, PartData>>,
): Project {
  const out = { ...parts.plan.project };
  const target = out as unknown as Record<string, unknown>;
  for (const field of FIELDS) {
    const from = parts[PART_OF[field]]?.project;
    if (from && from[field] !== undefined) target[field] = from[field];
  }
  const links = parts.money?.links;
  return links ? { ...out, ...throughLinks(out, (key) => links[key] ?? null) } : out;
}

/** Části, kterých se změna týká. Zaniklý prvek bere svůj odkaz na peníze s sebou. */
export function changedParts(before: Project, after: Project): SharePart[] {
  const fields = FIELDS.filter((f) => before[f] !== after[f]);
  const hit = new Set<SharePart>();
  if (fields.some((f) => f in LINKED)) {
    const [a, b] = [before, after].map((p) => throughLinks(p, () => null)) as [
      Partial<Project>,
      Partial<Project>,
    ];
    for (const f of fields) if (f in LINKED && !same(a[f], b[f])) hit.add(PART_OF[f]);
    const old = allLinks(before);
    if (Object.entries(allLinks(after)).some(([k, v]) => !same(old[k] ?? null, v)))
      hit.add('money');
  }
  for (const f of fields) if (!(f in LINKED) && !same(before[f], after[f])) hit.add(PART_OF[f]);
  return SHARE_PARTS.filter((p) => hit.has(p));
}
const LINKED: Partial<Record<keyof Project, true>> = {
  siteStages: true,
  defects: true,
  diary: true,
  energy: true,
};

export function mergeParts(
  base: PartData,
  mine: PartData,
  theirs: PartData,
): { data: PartData; conflicts: MergeConflict[] } {
  const { project, conflicts } = mergeProjects(base.project, mine.project, theirs.project);
  const links: MoneyLinks = {};
  for (const key of new Set([...Object.keys(mine.links), ...Object.keys(theirs.links)])) {
    const [b, m, t] = [base, mine, theirs].map((d) => d.links[key]);
    const v = same(m, b) ? t : m;
    if (v !== undefined) links[key] = v;
  }
  return { data: { project, links }, conflicts };
}

export const allows = (rights: AccessRights, part: SharePart) => rights[part] === 'write';
/** Správce smí vše; peníze odkazují na etapy a kontakty, proto bez záznamů nejdou. */
export function fixRights(r: AccessRights): AccessRights {
  if (r.admin) return { plan: 'write', records: 'write', money: 'write', admin: true };
  return {
    plan: r.plan === 'none' ? 'read' : r.plan,
    records: r.records === 'none' && r.money !== 'none' ? 'read' : r.records,
    money: r.money,
    admin: false,
  };
}
const REFUSED: Record<SharePart, string> = {
  plan: 'Výkres a návrh můžete v této sdílené stavbě jen číst.',
  records: 'Záznamy ze stavby můžete v této sdílené stavbě jen číst.',
  money: 'Peníze a smlouvy nemůžete v této sdílené stavbě měnit.',
};
/** Kontrola pro `History.guard`: krok, který mění část bez práva zápisu, neprojde. */
export const onlyWritable = (rights: AccessRights) => (before: Project, after: Project) => {
  const part = changedParts(before, after).find((p) => !allows(rights, p));
  if (part) throw new CommandError(REFUSED[part]);
};
