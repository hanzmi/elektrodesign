import type { PanelDevice, PanelDeviceKind } from '@ed/core';

/** Plánovač pracuje s libovolnými řetězcovými id (v modelu `Id`, v testech popisky). */
type Id = string;

/** Poloha na liště: řada (od 0) a první modul zleva (od 0). */
export interface SlotPos {
  row: number;
  index: number;
}

/**
 * Automatické rozložení přístrojů rozvaděče na DIN lišty (SPEC Modul 5, M5a). Čistá funkce:
 * vstupem jsou přístroje a skříň, výstupem polohy, využití a nálezy. Ručně umístěné přístroje
 * (`pinned`) zůstanou, kde jsou, a ostatní je obtečou.
 */

export interface LayoutDevice {
  id: Id;
  kind: PanelDeviceKind;
  label: string;
  poles: number | null;
  channels: number | null;
  channelType?: PanelDevice['channelType'];
  modules: number | null;
  rcdId: Id | null;
  slot: SlotPos | null;
  /** Poloha je ruční (přetažená uživatelem nebo zamčená) – rozložení ji nemění. */
  pinned: boolean;
}

export interface LayoutEnclosure {
  rows: number | null;
  modulesPerRow: number | null;
  reservePct: number | null;
  /** Moduly pro svorky a držáky z příslušenství; na liště nemají určené místo. */
  extraModules?: number;
}

export type LayoutIssue =
  /** Skupina (chránič s jističi) je delší než řada, musela se rozdělit. */
  | { kind: 'groupSplit'; deviceId: Id }
  /** Přístroje se nevešly; `suggested` = nejmenší typická skříň, do které se vejdou s rezervou. */
  | {
      kind: 'noSpace';
      missingModules: number;
      suggested: { rows: number; modulesPerRow: number } | null;
    }
  /** Ručně umístěný přístroj leží mimo skříň nebo přes jiný. */
  | { kind: 'pinnedOutside'; deviceId: Id }
  /** Volných modulů je méně než požadovaná rezerva. */
  | { kind: 'reserveShort'; freeModules: number; requiredModules: number };

export interface LayoutResult {
  slots: Record<Id, SlotPos | null>;
  rows: number;
  modulesPerRow: number;
  usedModules: number;
  freeModules: number;
  /** Skříň zvolená automaticky (byla nezadaná); null = použitá zadaná. */
  chosenEnclosure: { rows: number; modulesPerRow: number } | null;
  issues: LayoutIssue[];
}

/**
 * Výchozí šířky v modulech (TE, 17,5 mm) podle druhu a pólů – běžné hodnoty trhu, ne hodnoty
 * z normy (M5 Q29). Zadaná šířka přístroje (`modules`) má vždy přednost.
 */
export function defaultModules(
  d: Pick<PanelDevice, 'kind' | 'poles' | 'channels' | 'modules'> &
    Partial<Pick<PanelDevice, 'channelType'>>,
): number {
  if (d.modules !== null) return d.modules;
  const poles = d.poles;
  switch (d.kind) {
    case 'breaker':
      return poles ?? 1;
    case 'rcd':
      return poles !== null && poles <= 2 ? 2 : 4;
    case 'rcbo':
      return poles !== null && poles >= 3 ? 4 : 2;
    case 'mainSwitch':
      return poles ?? 3;
    case 'spd':
      return poles ?? 4;
    case 'meter':
      return poles !== null && poles <= 2 ? 1 : 4;
    case 'contactor':
      return 2;
    case 'relay':
      return 1;
    case 'knxPsu':
      return 4;
    case 'knxIp':
      return 2;
    case 'knxBinaryInput':
      return 2;
    case 'knxActuator':
      // LED aktory 12/24 V do čtyř kanálů bývají dvoumodulové
      return (d.channelType === 'ledCv' || d.channelType === 'ledCc') && (d.channels ?? 4) <= 4
        ? 2
        : 4;
    case 'terminalN':
    case 'terminalPe':
      return 3;
    case 'terminalBlock':
    case 'voltageRelay':
      return 1;
    case 'fuseSwitch':
      return poles ?? 1;
    case 'afdd':
    case 'timer':
    case 'transformer':
      return 2;
    case 'socketDin':
      return 3;
    case 'dcSupply':
      return 4;
    case 'knxCoupler':
    case 'knxUsb':
    case 'knxLogic':
    case 'knxGateway':
      return 2;
  }
}

/** Šířka modulu (TE) na DIN liště, mm. */
export const MODULE_WIDTH_MM = 17.5;

const FUSE_PREFIX = 'fuse:';
/** Id pojistky aktoru mezi přístroji na liště. */
export const fuseRailId = <T extends string>(actuatorId: T): T =>
  `${FUSE_PREFIX}${actuatorId}` as T;
/** Aktor, kterému pojistka na liště patří; null = id není pojistka. */
export const fuseOwner = <T extends string>(id: T): T | null =>
  id.startsWith(FUSE_PREFIX) ? (id.slice(FUSE_PREFIX.length) as T) : null;

/** Místo pojistkové svorky na liště: 8 mm = půl modulu, jako jediná může ležet v půli rastru. */
export const FUSE_MODULES = 0.5;

/** Místo na liště v modulech: přístroje celé moduly, pojistková svorka půl. */
export const railWidth = (d: Parameters<typeof defaultModules>[0] & { id?: string }): number =>
  d.id && fuseOwner(d.id) ? FUSE_MODULES : Math.max(1, Math.ceil(defaultModules(d)));

/**
 * Typické velikosti skříní (řady × moduly na řadu) seřazené od nejmenší – nabídka trhu pro
 * automatický návrh, ne hodnoty z normy (M5 Q30).
 */
export const TYPICAL_ENCLOSURES: readonly { rows: number; modulesPerRow: number }[] = [
  1, 2, 3, 4, 5, 6,
]
  .flatMap((rows) => [12, 18, 24].map((modulesPerRow) => ({ rows, modulesPerRow })))
  .sort((a, b) => a.rows * a.modulesPerRow - b.rows * b.modulesPerRow || a.rows - b.rows);

/** Oddíly rozvaděče v pořadí ze SPEC; oddíl s `newRow` začíná na nové řadě. */
type Section = { kinds: PanelDeviceKind[]; newRow: boolean };

const byLabel = (a: LayoutDevice, b: LayoutDevice) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true }) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Bloky (skupiny přístrojů, které se nemají dělit) v pořadí ze SPEC. */
function blocks(devices: LayoutDevice[]): { devices: LayoutDevice[]; newRow: boolean }[] {
  const free = devices.filter((d) => !d.pinned).sort(byLabel);
  const used = new Set<Id>();
  const out: { devices: LayoutDevice[]; newRow: boolean }[] = [];
  const take = (list: LayoutDevice[], newRow = false) => {
    const fresh = list.filter((d) => !used.has(d.id));
    if (!fresh.length) return;
    fresh.forEach((d) => used.add(d.id));
    out.push({ devices: fresh, newRow });
  };
  const single = (s: Section) => {
    let first = s.newRow;
    const inSection = free
      .filter((x) => s.kinds.includes(x.kind))
      .sort((a, b) => s.kinds.indexOf(a.kind) - s.kinds.indexOf(b.kind) || byLabel(a, b));
    for (const d of inSection) {
      take([d], first);
      first = false;
    }
  };
  // přívod → přepěťová ochrana → hlavní vypínač
  single({ kinds: ['meter'], newRow: false });
  single({ kinds: ['spd'], newRow: false });
  single({ kinds: ['mainSwitch'], newRow: false });
  // skupiny chránič + jističe (RCBO a jističe pod ním)
  for (const rcd of free.filter((d) => d.kind === 'rcd'))
    take([rcd, ...free.filter((d) => d.rcdId === rcd.id && d.kind !== 'rcd')]);
  // samostatné jednofázové vývody (RCBO, jističe bez chrániče)
  const threePhase = (d: LayoutDevice) => (d.poles ?? 1) >= 3;
  for (const d of free.filter((x) => x.kind === 'rcbo' && !threePhase(x))) take([d]);
  for (const d of free.filter((x) => x.kind === 'breaker' && !threePhase(x))) take([d]);
  // 400 V vývody, stykače a relé
  for (const d of free.filter((x) => (x.kind === 'breaker' || x.kind === 'rcbo') && threePhase(x)))
    take([d]);
  single({
    kinds: [
      'fuseSwitch',
      'afdd',
      'contactor',
      'relay',
      'timer',
      'voltageRelay',
      'socketDin',
      'transformer',
      'dcSupply',
    ],
    newRow: false,
  });
  // KNX řada
  single({
    kinds: [
      'knxPsu',
      'knxCoupler',
      'knxIp',
      'knxUsb',
      'knxLogic',
      'knxGateway',
      'knxActuator',
      'knxBinaryInput',
    ],
    newRow: true,
  });
  // svorky
  single({ kinds: ['terminalBlock', 'terminalN', 'terminalPe'], newRow: true });
  // jističe pod chráničem, který v rozvaděči není (neplatný odkaz) – na konec
  take(free.filter((d) => !used.has(d.id)));
  return out;
}

/** Rozmístí bloky do skříně dané velikosti. */
function fill(
  devices: LayoutDevice[],
  rows: number,
  perRow: number,
): Omit<LayoutResult, 'chosenEnclosure'> {
  // obsazení po půlmodulech (pojistkové svorky)
  const occupied: boolean[][] = Array.from({ length: rows }, () =>
    Array<boolean>(perRow * 2).fill(false),
  );
  const slots: Record<Id, SlotPos | null> = {};
  const issues: LayoutIssue[] = [];
  const width = railWidth;
  const mark = (row: number, index: number, w: number) => {
    for (let i = index * 2; i < (index + w) * 2; i++) occupied[row]![i] = true;
  };
  const freeAt = (row: number, index: number, w: number) => {
    if (row >= rows || index + w > perRow) return false;
    for (let i = index * 2; i < (index + w) * 2; i++) if (occupied[row]![i]) return false;
    return true;
  };

  // ruční polohy napřed
  for (const d of [...devices].filter((x) => x.pinned).sort(byLabel)) {
    const s = d.slot;
    if (s && freeAt(s.row, s.index, width(d))) {
      mark(s.row, s.index, width(d));
      slots[d.id] = { ...s };
    } else {
      slots[d.id] = s ? { ...s } : null;
      issues.push({ kind: 'pinnedOutside', deviceId: d.id });
    }
  }

  let row = 0;
  let index = 0;
  let missing = 0;
  /** První volné místo pro šířku w od kurzoru v téže řadě; null = v řadě není. */
  const findInRow = (r: number, from: number, w: number): number | null => {
    for (let i = from; i + w <= perRow; i++) if (freeAt(r, i, w)) return i;
    return null;
  };
  const place = (d: LayoutDevice): boolean => {
    const w = width(d);
    while (row < rows) {
      const at = findInRow(row, index, w);
      if (at !== null) {
        mark(row, at, w);
        slots[d.id] = { row, index: at };
        index = at + w;
        return true;
      }
      row += 1;
      index = 0;
    }
    slots[d.id] = null;
    missing += w;
    return false;
  };

  for (const b of blocks(devices)) {
    if (b.newRow && index > 0) {
      row += 1;
      index = 0;
    }
    const total = b.devices.reduce((s, d) => s + width(d), 0);
    if (total <= perRow) {
      // celý blok do jedné řady: od kurzoru, jinak na další řadu, kde je souvislé místo
      let r = row;
      let from = index;
      let at: number | null = null;
      while (r < rows) {
        at = findInRow(r, from, total);
        if (at !== null) break;
        r += 1;
        from = 0;
      }
      if (at !== null) {
        row = r;
        index = at;
        for (const d of b.devices) place(d);
        continue;
      }
    } else {
      issues.push({ kind: 'groupSplit', deviceId: b.devices[0]!.id });
    }
    for (const d of b.devices) place(d);
  }

  const capacity = rows * perRow;
  const used = devices.reduce((s, d) => s + (slots[d.id] ? width(d) : 0), 0);
  if (missing > 0) issues.push({ kind: 'noSpace', missingModules: missing, suggested: null });
  return {
    slots,
    rows,
    modulesPerRow: perRow,
    usedModules: used,
    freeModules: capacity - used,
    issues,
  };
}

const requiredReserve = (capacity: number, pct: number | null) =>
  pct ? Math.ceil((capacity * pct) / 100) : 0;

const fits = (r: Omit<LayoutResult, 'chosenEnclosure'>, pct: number | null, extra: number) =>
  !r.issues.some((i) => i.kind === 'noSpace' || i.kind === 'pinnedOutside') &&
  r.freeModules - extra >= requiredReserve(r.rows * r.modulesPerRow, pct);

/** Nejmenší typická skříň, do které se přístroje vejdou s rezervou. */
function smallestFitting(devices: LayoutDevice[], pct: number | null, extra: number) {
  for (const e of TYPICAL_ENCLOSURES) {
    const r = fill(devices, e.rows, e.modulesPerRow);
    if (fits(r, pct, extra)) return { enclosure: e, result: r };
  }
  return null;
}

export function planPanelLayout(devices: LayoutDevice[], enclosure: LayoutEnclosure): LayoutResult {
  const sorted = [...devices].sort(byLabel);
  const { reservePct: pct, extraModules: extra = 0 } = enclosure;
  if (enclosure.rows === null || enclosure.modulesPerRow === null) {
    const best = smallestFitting(sorted, pct, extra);
    if (best) return { ...best.result, chosenEnclosure: best.enclosure };
    // nevejde se ani do největší: rozmísti do největší a nahlas chybějící místo
    const largest = TYPICAL_ENCLOSURES[TYPICAL_ENCLOSURES.length - 1]!;
    const r = fill(sorted, largest.rows, largest.modulesPerRow);
    return { ...r, chosenEnclosure: largest };
  }
  const r = fill(sorted, enclosure.rows, enclosure.modulesPerRow);
  const issues = r.issues.map((i) =>
    i.kind === 'noSpace'
      ? { ...i, suggested: smallestFitting(sorted, pct, extra)?.enclosure ?? null }
      : i,
  );
  const need = requiredReserve(r.rows * r.modulesPerRow, pct);
  const free = r.freeModules - extra;
  if (!issues.some((i) => i.kind === 'noSpace') && free < need)
    issues.push({ kind: 'reserveShort', freeModules: free, requiredModules: need });
  return { ...r, issues, chosenEnclosure: null };
}

export interface RowItem {
  id: Id;
  index: number;
  w: number;
  /** Přístroj, se kterým se nesmí hýbat. */
  fixed: boolean;
}

/** Rastr polohy: pojistka na půl modulu, přístroje na celé. */
const gridOf = (w: number) => (w < 1 ? w : 1);

/**
 * Vložení přístroje šířky `w` na místo `index` řady: je-li obsazené, ostatní se rozestoupí co
 * nejméně. `from` = dosavadní místo v téže řadě (uvolní se), jinak null. Vrací místa všech
 * přístrojů řady, vkládaného pod `self`; null = nevejde se.
 */
export function insertInRow(
  items: readonly RowItem[],
  moved: { w: number; from: number | null },
  index: number,
  perRow: number,
): { self: number; others: Record<Id, number> } | null {
  const { w, from } = moved;
  const step = gridOf(w);
  const at = Math.min(Math.round(index / step) * step, perRow - w);
  if (at < 0) return null;
  const others = Object.fromEntries(items.map((o) => [o.id, o.index])) as Record<Id, number>;
  if (!items.some((o) => at < o.index + o.w && o.index < at + w)) return { self: at, others };
  const right = from !== null && at > from;
  const sorted = [...items].sort((a, b) => a.index - b.index);
  const before = sorted.filter((o) => {
    // přednost má hrana, ve směru které přístroj táhneme: ta musí přejít střed souseda
    const c = o.index + o.w / 2;
    return right ? c <= at + w : c < at;
  });
  const after = sorted.filter((o) => !before.includes(o));
  // přesun doprava: přístroje mezi starým a novým místem zaplní uvolněnou mezeru
  const passed = right ? before.filter((o) => o.index > from) : [];
  const shift = passed.some((o) => o.fixed) ? 0 : w;
  const seq = [
    ...before.map((o) => ({
      ...o,
      index: passed.includes(o)
        ? Math.ceil((o.index - shift) / gridOf(o.w)) * gridOf(o.w)
        : o.index,
    })),
    { id: null, index: at, w, fixed: false },
    ...after,
  ];
  let end = 0;
  for (const o of seq) {
    const s = gridOf(o.w);
    if (!o.fixed) o.index = Math.max(o.index, Math.ceil(end / s) * s);
    end = o.index + o.w;
  }
  let limit = perRow;
  for (const o of [...seq].reverse()) {
    const s = gridOf(o.w);
    if (!o.fixed) o.index = Math.min(o.index, Math.floor((limit - o.w) / s) * s);
    if (o.index + o.w > limit) return null;
    limit = o.index;
  }
  if (limit < 0) return null;
  return {
    self: seq.find((o) => o.id === null)!.index,
    others: Object.fromEntries(seq.flatMap((o) => (o.id ? [[o.id, o.index]] : []))) as Record<
      Id,
      number
    >,
  };
}

/** První volné místo šířky `w` (TE) na liště, řada po řadě zleva; null = nevejde se. */
export function firstFreeSlot(
  occupied: { row: number; index: number; w: number }[],
  rows: number,
  perRow: number,
  w: number,
): { row: number; index: number } | null {
  for (let row = 0; row < rows; row++)
    for (let index = 0; index + w <= perRow; index++)
      if (!occupied.some((o) => o.row === row && index < o.index + o.w && o.index < index + w))
        return { row, index };
  return null;
}
