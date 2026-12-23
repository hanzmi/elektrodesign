import type { CatalogItem } from '@ed/catalog';
import { type Id, type Project, connectionOfDevice, defineCommand, CommandError } from '@ed/core';
import {
  childrenIndex,
  isExtraLowVoltage,
  ledChannelCount,
  ledSpan,
  traceToPanel,
} from './connections';

/**
 * LED pásky: příkon z délky a spotřeby na metr a průřez vodiče podle úbytku napětí na kabelu od
 * KNX stmívače nebo zdroje. Povolený úbytek zadává uživatel; počítá se jen úbytek, ne proudová
 * zatížitelnost kabelu (hodnoty z norem chybí).
 */

/** Měrná vodivost mědi při 20 °C, m/(Ω·mm²). */
export const COPPER_CONDUCTIVITY = 56;

/** Vyráběné průřezy měděných vodičů, mm². */
export const WIRE_SECTIONS_MM2 = [0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10] as const;

export type ItemOf = (code: string) => CatalogItem | null;

const itemAt = (p: Project, itemOf: ItemOf, id: Id) => itemOf(p.devices[id]?.catalogCode ?? '');

/**
 * Spotřeba na metr po barvách v pořadí žil; null = u některé barvy chybí. Jednobarevný pásek má
 * jedinou hodnotu. Rozdělení jen z celkové spotřeby neodhadujeme.
 */
export function ledColorWattsPerM(p: Project, itemOf: ItemOf, id: Id): number[] | null {
  const led = p.devices[id]?.led;
  const n = ledChannelCount(itemAt(p, itemOf, id));
  const own = n === 1 ? [led?.wattsPerM ?? null] : (led?.colorWattsPerM ?? []);
  return own.length === n && own.every((w) => w !== null) ? (own as number[]) : null;
}

/** Spotřeba celého pásku na metr: součet barev, jinak zadaná celková hodnota. */
export function ledWattsPerM(p: Project, itemOf: ItemOf, id: Id): number | null {
  const colors = ledColorWattsPerM(p, itemOf, id);
  return colors ? colors.reduce((a, w) => a + w, 0) : (p.devices[id]?.led?.wattsPerM ?? null);
}

/** Příkon pásku, W; null = není to pásek nebo chybí délka či spotřeba na metr. */
export function ledStripPowerW(p: Project, itemOf: ItemOf, id: Id): number | null {
  const led = p.devices[id]?.led;
  if (itemAt(p, itemOf, id)?.led?.role !== 'strip' || !led?.lengthM) return null;
  const perM = ledWattsPerM(p, itemOf, id);
  return perM ? perM * led.lengthM : null;
}

/**
 * Příkon prvku pro součty obvodu: pásek z délky, zdroj a ovladač s připojenými pásky 0 (zátěž
 * jsou pásky za nimi), ostatní z katalogu; null = neznámý.
 */
export function devicePowerW(p: Project, itemOf: ItemOf, id: Id): number | null {
  const item = itemAt(p, itemOf, id);
  const role = item?.led?.role;
  if (item?.category === 'luminaire' && role !== 'strip' && p.devices[id]?.light)
    return p.devices[id]!.light!.watts;
  if (role === 'strip') return ledStripPowerW(p, itemOf, id) ?? item?.electrical?.powerW ?? null;
  if (
    (role === 'supply' || role === 'controller') &&
    Object.values(p.connections).some((c) => c.to.kind === 'device' && c.to.deviceId === id)
  )
    return 0;
  return item?.electrical?.powerW ?? null;
}

/** Součet pásků na prvku a za ním (pro zdroj a ovladač potřebný výkon). */
export function ledLoad(
  p: Project,
  itemOf: ItemOf,
  id: Id,
  index = childrenIndex(p),
): { watts: number; strips: number; unknown: number } {
  const out = { watts: 0, strips: 0, unknown: 0 };
  const seen = new Set<Id>();
  const walk = (x: Id) => {
    if (seen.has(x)) return;
    seen.add(x);
    const item = itemAt(p, itemOf, x);
    if (item?.led?.role === 'strip' && isExtraLowVoltage(item)) {
      out.strips += 1;
      const w = ledStripPowerW(p, itemOf, x);
      if (w === null) out.unknown += 1;
      else out.watts += w;
    }
    (index.get(x) ?? []).forEach(walk);
  };
  walk(id);
  return out;
}

export interface LedChannelLoad {
  channel: number;
  /** Pásek připojený na kanál a barva (pořadí žíly), kterou kanál napájí. */
  deviceId: Id;
  color: number;
  colors: number;
  /** Příkon barvy všech pásků na kanálu (i zapojených za sebou), W, a proud, A. */
  watts: number;
  amps: number;
  /** Pásky bez spotřeby po barvách nebo bez délky (v součtu chybí). */
  unknown: number;
  /** Proud je nad nejvyšším proudem kanálu. */
  over: boolean;
}

/** Zatížení kanálů LED aktoru pásky: proud každé barvy proti nejvyššímu proudu kanálu. */
export function ledChannelLoads(
  p: Project,
  itemOf: ItemOf,
  panelDeviceId: Id,
  index = childrenIndex(p),
): LedChannelLoad[] {
  const max = p.panelDevices[panelDeviceId]?.channelMaxA ?? null;
  const out = new Map<number, LedChannelLoad>();
  for (const c of Object.values(p.connections)) {
    if (c.to.kind !== 'panelDevice' || c.to.panelDeviceId !== panelDeviceId) continue;
    const item = itemAt(p, itemOf, c.deviceId);
    const voltageV = item?.led?.voltageV;
    if (item?.led?.role !== 'strip' || !voltageV || !isExtraLowVoltage(item)) continue;
    const colors = ledChannelCount(item);
    const span = ledSpan(c.to, colors);
    const seen = new Set<Id>();
    const queue = [c.deviceId];
    for (let id = queue.pop(); id; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(index.get(id) ?? []));
      const perM = ledColorWattsPerM(p, itemOf, id);
      const lengthM = p.devices[id]?.led?.lengthM;
      span.forEach((channel, color) => {
        const load = out.get(channel) ?? {
          channel,
          deviceId: c.deviceId,
          color,
          colors,
          watts: 0,
          amps: 0,
          unknown: 0,
          over: false,
        };
        out.set(channel, load);
        const w = perM?.[color];
        if (!w || !lengthM) load.unknown += 1;
        else {
          load.watts += w * lengthM;
          load.amps += (w * lengthM) / voltageV;
        }
        load.over = max !== null && load.amps > max + 1e-6;
      });
    }
  }
  return [...out.values()].sort((a, b) => a.channel - b.channel);
}

/** Zdroj malého napětí: rozvaděč (zdroje na liště napájejí LED aktory v něm), nebo zdroj v místnosti. */
export interface DcSource {
  voltageV: number;
  at: { kind: 'panel'; panelId: Id } | { kind: 'device'; deviceId: Id };
  /** Příkon připojených pásků, W, jejich počet a kolik z nich nemá spotřebu nebo délku. */
  needW: number;
  strips: number;
  unknown: number;
  /** Součet známých výkonů zdrojů, W; počet zdrojů a kolik z nich výkon nemá. */
  installedW: number;
  supplies: number;
  unrated: number;
}

export interface DcVoltage {
  voltageV: number;
  needW: number;
  unknown: number;
  installedW: number;
  unrated: number;
  /** Některý zdroj je přetížený nebo chybí (přebytek jinde mu nepomůže). */
  short: boolean;
  sources: DcSource[];
}

/** Chybí zdroji výkon pro připojené pásky? Zdroj bez zadaného výkonu se nepočítá. */
export const dcShort = (s: Pick<DcSource, 'needW' | 'installedW'>): boolean =>
  s.needW > s.installedW + 1e-6;

/**
 * Bilance malého napětí: potřeba připojených LED pásků proti výkonu instalovaných zdrojů, po
 * napětích a místech. Pásky na LED aktoru napájí zdroje na liště téhož rozvaděče, pásky za
 * zdrojem v místnosti tento zdroj. Zdroje na liště bez zadaného napětí jsou v `noVoltage`.
 */
export function dcBalance(
  p: Project,
  itemOf: ItemOf,
): { voltages: DcVoltage[]; noVoltage: Id[]; loose: number } {
  const sources = new Map<string, DcSource>();
  const at = (voltageV: number, where: DcSource['at']) => {
    const key = `${voltageV}#${where.kind === 'panel' ? where.panelId : where.deviceId}`;
    let s = sources.get(key);
    if (!s) {
      s = {
        voltageV,
        at: where,
        needW: 0,
        strips: 0,
        unknown: 0,
        installedW: 0,
        supplies: 0,
        unrated: 0,
      };
      sources.set(key, s);
    }
    return s;
  };
  const supply = (s: DcSource, w: number | null | undefined) => {
    s.supplies += 1;
    if (w) s.installedW += w;
    else s.unrated += 1;
  };
  const noVoltage: Id[] = [];
  for (const pd of Object.values(p.panelDevices)) {
    if (pd.kind !== 'dcSupply') continue;
    if (!pd.dcVoltageV) noVoltage.push(pd.id);
    else supply(at(pd.dcVoltageV, { kind: 'panel', panelId: pd.panelId }), pd.dcPowerW);
  }
  for (const d of Object.values(p.devices)) {
    const led = itemOf(d.catalogCode)?.led;
    if (led?.role === 'supply' && led.voltageV)
      supply(at(led.voltageV, { kind: 'device', deviceId: d.id }), d.supplyW);
  }

  let loose = 0;
  for (const d of Object.values(p.devices)) {
    const item = itemOf(d.catalogCode);
    if (item?.led?.role !== 'strip' || !item.led.voltageV || !isExtraLowVoltage(item)) continue;
    const { path, terminal } = traceToPanel(p, d.id);
    const local = path.find((x) => itemAt(p, itemOf, x)?.led?.role === 'supply');
    const panelId = terminal ? p.panelDevices[terminal.panelDeviceId]?.panelId : undefined;
    if (!local && !panelId) {
      loose += 1;
      continue;
    }
    const s = at(
      item.led.voltageV,
      local ? { kind: 'device', deviceId: local } : { kind: 'panel', panelId: panelId! },
    );
    const w = ledStripPowerW(p, itemOf, d.id);
    s.strips += 1;
    if (w === null) s.unknown += 1;
    else s.needW += w;
  }

  const byVoltage = new Map<number, DcSource[]>();
  for (const s of sources.values())
    byVoltage.set(s.voltageV, [...(byVoltage.get(s.voltageV) ?? []), s]);
  const sum = (xs: DcSource[], k: 'needW' | 'unknown' | 'installedW' | 'unrated') =>
    xs.reduce((a, x) => a + x[k], 0);
  return {
    voltages: [...byVoltage]
      .sort(([a], [b]) => a - b)
      .map(([voltageV, xs]) => ({
        voltageV,
        needW: sum(xs, 'needW'),
        unknown: sum(xs, 'unknown'),
        installedW: sum(xs, 'installedW'),
        unrated: sum(xs, 'unrated'),
        short: xs.some(dcShort),
        sources: xs,
      })),
    noVoltage,
    loose,
  };
}

/** Napětí pásků připojených na LED aktor; null = žádný pásek nebo různá napětí. */
export function actuatorLedVoltage(p: Project, itemOf: ItemOf, panelDeviceId: Id): number | null {
  const volts = new Set<number>();
  for (const c of Object.values(p.connections)) {
    const led = itemAt(p, itemOf, c.deviceId)?.led;
    if (
      c.to.kind === 'panelDevice' &&
      c.to.panelDeviceId === panelDeviceId &&
      led?.role === 'strip' &&
      led.voltageV
    )
      volts.add(led.voltageV);
  }
  return volts.size === 1 ? [...volts][0]! : null;
}

/** Průřez žíly z označení kabelu (`CYKY-O 2×1,5`, `H05VV-F 4G1,5`); null = neznámý. */
export function conductorSectionMm2(cableType: string | null): number | null {
  // sdělovací kabely mají v označení průměr žíly (J-Y(St)Y 2×2×0,8), ne průřez
  if (!cableType || /^J-?Y|[x×]\s*\d+\s*[x×]/i.test(cableType)) return null;
  const m = cableType.match(/\d\s*[x×G]\s*(\d+(?:[.,]\d+)?)(?:\s*mm2|\s*mm²)?\s*$/i);
  return m ? Number(m[1]!.replace(',', '.')) : null;
}

export type LedSizingGap = 'power' | 'cable' | 'limit';

export interface LedSizing {
  voltageV: number;
  /** Proud kabelem pásku (pásek a pásky zapojené za ním), A; null = chybí spotřeba nebo délka. */
  currentA: number | null;
  /** Délka kabelů od KNX stmívače nebo zdroje k pásku, mm; null = některý kabel nemá trasu. */
  cableMm: number | null;
  /** Úbytek na celé cestě pro vyráběné průřezy, % napětí pásku; prázdné = nejde spočítat. */
  drops: { sectionMm2: number; dropPct: number }[];
  /** Nejmenší průřez v povoleném úbytku; null = nejde spočítat, nebo nestačí ani největší. */
  recommendedMm2: number | null;
  /** Úbytek s kabely, které jsou na cestě zvolené; null = některý průřez není známý. */
  chosenPct: number | null;
  /** Úbytek je počítaný po barvách (všechny svítí naplno, platí ta nejhorší). */
  byColor: boolean;
  /** Úbytek se zvolenými kabely pro každou barvu, %; null = nepočítá se po barvách. */
  chosenByColor: number[] | null;
  gaps: LedSizingGap[];
}

/**
 * Průřez vodiče k LED pásku. Cesta vede od pásku přes předchozí pásky a ovladač ke zdroji nebo ke
 * kanálu aktoru v rozvaděči; úsekem teče proud všech pásků za ním. Společným plusem teče proud
 * všech barev, zpětnou žílou jen proud její barvy; průřez určuje barva s největším úbytkem. Chybí-li
 * některému pásku spotřeba po barvách, počítá se plný proud v obou směrech (bezpečná strana).
 */
export function ledSizing(
  p: Project,
  itemOf: ItemOf,
  cableOf: (deviceId: Id) => { lengthMm: number | null; cableType: string | null } | undefined,
  id: Id,
): LedSizing | null {
  const item = itemAt(p, itemOf, id);
  const voltageV = item?.led?.voltageV;
  if (item?.led?.role !== 'strip' || !voltageV || !isExtraLowVoltage(item)) return null;
  const index = childrenIndex(p);
  const currentOf = (x: Id) => {
    const load = ledLoad(p, itemOf, x, index);
    return load.unknown > 0 ? null : load.watts / voltageV;
  };

  const colors = ledChannelCount(item);
  /** Proud barvy na pásku a na všech páscích za ním; null = některý nemá spotřebu po barvách. */
  const colorCurrents = (from: Id): number[] | null => {
    const sum: number[] = Array(colors).fill(0);
    const visited = new Set<Id>();
    const queue = [from];
    for (let x = queue.pop(); x; x = queue.pop()) {
      if (visited.has(x)) continue;
      visited.add(x);
      queue.push(...(index.get(x) ?? []));
      const perM = ledColorWattsPerM(p, itemOf, x);
      const lengthM = p.devices[x]?.led?.lengthM;
      if (perM?.length !== colors || !lengthM) return null;
      perM.forEach((w, i) => (sum[i]! += (w * lengthM) / voltageV));
    }
    return sum;
  };

  // po úsecích až ke zdroji: proud tam a zpět × délka, pro vodiče zpět po barvách i plným proudem
  type Part = { metres: number; amps: number; back: number[] | null; section: number | null };
  const parts: Part[] = [];
  let mm: number | null = 0;
  let known = true;
  let reached = false;
  const seen = new Set<Id>();
  for (let cur: Id | null = id; cur && !seen.has(cur) && !reached;) {
    seen.add(cur);
    const link = connectionOfDevice(p, cur);
    if (!link) break;
    const cable = cableOf(cur);
    const length = cable?.lengthMm ?? null;
    const amps = currentOf(cur);
    const section = conductorSectionMm2(cable?.cableType ?? null);
    mm = mm === null || length === null ? null : mm + length;
    if (length === null || amps === null) known = false;
    else
      parts.push({
        metres: length / 1000,
        amps,
        // ovladač má jen dvě žíly, zpět jimi teče celý proud
        back:
          itemAt(p, itemOf, cur)?.led?.role === 'strip'
            ? colorCurrents(cur)
            : Array(colors).fill(amps),
        section,
      });
    const next: Id | null = link.to.kind === 'device' ? link.to.deviceId : null;
    reached = next === null || itemAt(p, itemOf, next)?.led?.role === 'supply';
    cur = next;
  }

  const currentA = currentOf(id);
  const cableMm = reached ? mm : null;
  const byColor = colors > 1 && parts.length > 0 && parts.every((x) => x.back !== null);
  /** Úbytek každé barvy (bez údajů po barvách jediná hodnota), %. */
  const dropsOf = (sectionOf: (x: Part) => number) =>
    Array.from({ length: byColor ? colors : 1 }, (_, i) => {
      const volts = parts.reduce(
        (sum, x) =>
          sum +
          ((x.amps + (byColor ? x.back![i]! : x.amps)) * x.metres) /
            COPPER_CONDUCTIVITY /
            sectionOf(x),
        0,
      );
      return (volts / voltageV) * 100;
    });
  const limit = p.ledMaxDropPct ?? null;
  const drops =
    cableMm === null || !known
      ? []
      : WIRE_SECTIONS_MM2.map((s) => ({
          sectionMm2: s,
          dropPct: Math.max(...dropsOf(() => s)),
        }));
  const chosen =
    drops.length > 0 && parts.every((x) => x.section !== null) ? dropsOf((x) => x.section!) : null;
  return {
    voltageV,
    currentA,
    cableMm,
    drops,
    recommendedMm2:
      limit === null ? null : (drops.find((d) => d.dropPct <= limit)?.sectionMm2 ?? null),
    chosenPct: chosen && Math.max(...chosen),
    byColor,
    chosenByColor: byColor ? chosen : null,
    gaps: [
      ...(drops.length === 0 && cableMm !== null ? (['power'] as const) : []),
      ...(currentA === null && cableMm === null ? (['power'] as const) : []),
      ...(cableMm === null ? (['cable'] as const) : []),
      ...(limit === null ? (['limit'] as const) : []),
    ],
  };
}

/** Nejmenší vyráběný průřez kabelu CYKY, mm². */
const CYKY_MIN_MM2 = 1.5;

/**
 * Kabel k pásku nebo ovladači na malé napětí: `CYKY-O 3×4` = společný plus a žíla na každou barvu
 * (digitální pásek plus, data a GND, ovladač dvě žíly). Průřez podle nejhoršího pásku, který kabel
 * napájí. Null = jiný prvek, chybí údaje pro výpočet, nebo nestačí ani největší průřez.
 */
export function ledCableType(
  p: Project,
  itemOf: ItemOf,
  cableOf: Parameters<typeof ledSizing>[2],
  id: Id,
  index = childrenIndex(p),
): string | null {
  const item = itemAt(p, itemOf, id);
  const role = item?.led?.role;
  if (!isExtraLowVoltage(item) || (role !== 'strip' && role !== 'controller')) return null;
  const cores = role === 'controller' ? 2 : item!.led!.digital ? 3 : ledChannelCount(item) + 1;
  let section = 0;
  const seen = new Set<Id>();
  const queue = [id];
  for (let x = queue.pop(); x; x = queue.pop()) {
    if (seen.has(x)) continue;
    seen.add(x);
    queue.push(...(index.get(x) ?? []));
    const size = ledSizing(p, itemOf, cableOf, x);
    if (!size) continue;
    if (size.recommendedMm2 === null) return null;
    section = Math.max(section, size.recommendedMm2, CYKY_MIN_MM2);
  }
  return section ? `CYKY-O ${cores}×${String(section).replace('.', ',')}` : null;
}

/** Povolený úbytek napětí na kabelech k LED páskům, % (pro celý projekt); null = nezadaný. */
export const setLedMaxDrop = defineCommand<{ pct: number | null }>(
  'project.setLedMaxDrop',
  (d, { pct }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Povolený úbytek mění jen uživatel.');
    if (pct !== null && !(pct > 0 && pct < 100))
      throw new CommandError('Povolený úbytek musí být mezi 0 a 100 %.');
    d.ledMaxDropPct = pct;
  },
);

// Combine manual groups and physical outputs transitively within the preview.
export function ledPreviewGroups(p: Project, itemOf: ItemOf, ids: Id[]) {
  const groups = new Map<Id, string>(),
    outputs = new Map<Id, string>();
  const seen = new Map<string, Id>();
  for (const id of ids) {
    const d = p.devices[id];
    const item = itemAt(p, itemOf, id);
    if (!d || item?.led?.role !== 'strip') continue;
    const { path, terminal } = traceToPanel(p, id);
    const root = path.at(-1);
    const to = root && connectionOfDevice(p, root)?.to;
    const control = path.find((x) => itemAt(p, itemOf, x)?.led?.role === 'controller');
    const count = ledChannelCount(item);
    let output: string | undefined;
    if (control) output = 'local/' + control + '/' + count;
    else if (
      terminal &&
      to &&
      to.kind === 'panelDevice' &&
      p.panelDevices[terminal.panelDeviceId]?.kind === 'knxActuator' &&
      !path.some((x) => itemAt(p, itemOf, x)?.led?.role === 'supply')
    ) {
      output = 'panel/' + to.panelDeviceId + '/' + ledSpan(to, count).join(',');
    }
    if (output) outputs.set(id, output);
    groups.set(id, d.lightGroupId ?? output ?? id);
    for (const link of [d.lightGroupId, output]) {
      if (!link) continue;
      const previous = seen.get(link);
      if (previous) {
        const old = groups.get(id)!;
        const next = groups.get(previous)!;
        if (old !== next)
          for (const [member, key] of groups) if (key === old) groups.set(member, next);
      }
      seen.set(link, id);
    }
  }
  return { groups, outputs };
}
