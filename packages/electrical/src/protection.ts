import { extraProducts } from '@ed/catalog';
import {
  type ConductorMaterial,
  type CableInsulation,
  type DeviceProtection,
  type DeviceProtectionPatch,
  type Id,
  type PanelDevice,
  type Project,
  type ProtectionSettings,
  type ProtectionSettingsPatch,
  type SupplyValue,
  CommandError,
  DEFAULT_PROTECTION,
  SPD_TYPES,
  connectionOfDevice,
  defineCommand,
  deviceProtectionPatch,
  isAssemblyBridge,
  isId,
  protectionSettingsPatch,
  protectionSettingsSchema,
} from '@ed/core';
import { type Finding, type RulesProfile, ruleParam } from '@ed/rules';
import { z } from 'zod';
import { type CableSizingRow, cableSizing } from './cable-sizing';
import { cableTerminal, panelFeeder, terminalLabel } from './connections';
import type { ItemOf } from './led';
import { channelBreaker } from './panel/supply';
import type { CableRow } from './routing/table';

/**
 * Ochrany a podmínky odpojení v síti TN: impedance smyčky, zkratové proudy, vypínací schopnost,
 * selektivita a SPD.
 *
 * Smyčka na konci obvodu = smyčka v hlavním rozvaděči + 2·ρ·L/S každého kabelu za provozní
 * teploty. Odpory se sčítají aritmeticky, proud tak vyjde menší než skutečný. Největší zkratový
 * proud v podružném rozvaděči naopak počítá s vodiči při 20 °C a s impedancí sítě kolmou na odpor
 * kabelu, vyjde tedy větší. Selektivita a koordinace SPD se nepočítají, platí jen údaje výrobce.
 *
 * Chybějící podklad dá `unknown`, splnění s nedoloženým údajem `unverified`.
 */

/** Rezistivita, Ω·mm²/m: při 20 °C a při dovolené provozní teplotě izolace. */
export const RESISTIVITY: Record<
  ConductorMaterial,
  { cold: number; hot: Record<CableInsulation, number> }
> = {
  Cu: { cold: 0.01851, hot: { PVC: 0.02221, XLPE: 0.02369 } },
  Al: { cold: 0.02941, hot: { PVC: 0.03529, XLPE: 0.03765 } },
};
export const RESISTIVITY_SOURCE =
  'Electrical Installation Guide, obr. G38 (IEC 60909-0, CENELEC TR 50480)';
/** Horní mez mžikové spouště jako násobek jmenovitého proudu. */
export const TRIP_MULTIPLE: Readonly<Record<string, number>> = { B: 5, C: 10, D: 20 };
export const TRIP_SOURCE = 'Electrical Installation Guide, obr. H31 (IEC 60898-1)';
/** Násobek reziduálního proudu, při kterém chránič vypne do 0,04 s. */
export const RCD_MULTIPLE = 5;
/** Nad tímto proudem smí koncový obvod odpojit i později než mžikovou spouští. */
const FAST_FINAL_MAX_A = 32;

export type ProtectionStatus = 'ok' | 'over' | 'unverified' | 'unknown';
export type ProtectionGap =
  /** posuzuje se jen síť TN */
  | 'network'
  | 'supplyLoop'
  | 'supplyShort'
  | 'feed'
  | 'length'
  | 'height'
  | 'section'
  | 'material'
  /** podle označení nejde poznat ochranný vodič */
  | 'pe'
  | 'rating'
  | 'characteristic'
  | 'residual'
  /** mžiková spoušť nestačí, pomalejší vypnutí jde ověřit jen z křivky výrobce */
  | 'tripCurve'
  | 'breaking'
  | 'upstream'
  | 'maker'
  /** doklad patří k jiným přístrojům nebo hodnotám */
  | 'stale'
  /** údaj nemá zdroj nebo je to odhad */
  | 'source'
  | 'spdData'
  | 'spdCoordination'
  | 'limit';

export interface LoopCheck {
  status: ProtectionStatus;
  /** Co rozhodlo: měření má přednost před neúplným výpočtem. */
  basis: 'calculated' | 'measured' | null;
  /** Nejhorší místo obvodu. */
  deviceId: Id | null;
  /** Vypočtená smyčka, Ω; při `complete: false` jen známá část. */
  calculatedOhm: number | null;
  complete: boolean;
  measuredOhm: number | null;
  /** Nejvyšší přípustná smyčka pro výpočet a pro měření, Ω. */
  maxOhm: number | null;
  maxMeasuredOhm: number | null;
  /** Proud, který zajistí vypnutí, A. */
  tripA: number | null;
  via: 'breaker' | 'rcd' | null;
  /** Nejmenší zkratový proud na konci obvodu, A. */
  ikMinA: number | null;
  /** Vyhovuje jen chránič; zkrat mezi L a N mžiková spoušť nevypne. */
  shortCircuitSlow: boolean;
  missing: ProtectionGap[];
}
export interface BreakingCheck {
  status: ProtectionStatus;
  ikMaxKa: number | null;
  /** Bez údajů o přívodu platí proud nadřazeného rozvaděče jako horní mez. */
  exact: boolean;
  breakingKa: number | null;
  /** Vyhovuje jen v kombinaci s předřazeným přístrojem. */
  backupKa: number | null;
  missing: ProtectionGap[];
}
export interface SelectivityCheck {
  status: ProtectionStatus;
  upstreamId: Id | 'main' | null;
  upstream: string | null;
  /** Null = úplná selektivita, nebo bez dokladu. */
  limitKa: number | null;
  missing: ProtectionGap[];
}
export interface BreakerProtection {
  panelDeviceId: Id;
  panelId: Id;
  label: string;
  rating: string;
  /** Null = vývod nic nenapájí. */
  loop: LoopCheck | null;
  breaking: BreakingCheck;
  selectivity: SelectivityCheck;
}
export interface SpdProtection {
  panelDeviceId: Id;
  panelId: Id;
  label: string;
  status: ProtectionStatus;
  data: DeviceProtection['spd'] | null;
  /** Skutečné předjištění, A. */
  fuseA: number | null;
  ikMaxKa: number | null;
  upstreamId: Id | null;
  upstream: string | null;
  failed: ('fuse' | 'isccr' | 'coordination')[];
  missing: ProtectionGap[];
}
export interface ProtectionReport {
  settings: ProtectionSettings;
  breakers: BreakerProtection[];
  spds: SpdProtection[];
}
export interface ProtectionOptions {
  itemOf: ItemOf;
  profile: RulesProfile;
  cables: readonly CableRow[];
}

const EPS = 1e-9;
const uniq = <T>(xs: T[]) => [...new Set(xs)];
const isBreaker = (pd: Pick<PanelDevice, 'kind'>) => pd.kind === 'breaker' || pd.kind === 'rcbo';
const cmp = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });

export const protectionSettings = (p: Project): ProtectionSettings =>
  p.protection ?? DEFAULT_PROTECTION;

/** Odpor smyčky kabelu, Ω: fázový a stejně velký ochranný vodič. */
export const cableLoopOhm = (v: { lengthM: number; sectionMm2: number; resistivity: number }) =>
  (2 * v.resistivity * v.lengthM) / v.sectionMm2;

const verified = (v: SupplyValue) => v.basis !== 'estimate' && v.source !== null;

const signature = (pd: PanelDevice) =>
  [pd.modelCode ?? '', pd.kind, pd.characteristic ?? '', pd.ratedCurrentA ?? '', pd.poles ?? '']
    .concat(pd.protection?.spd?.type ?? '')
    .join('/');
/** Podoba dvojice přístrojů, ke které doklad patří. */
const pairOf = (p: Project, down: PanelDevice, up: Id | 'main') => {
  const other = up === 'main' ? null : p.panelDevices[up];
  return `${signature(down)}|${up === 'main' ? `main/${p.mainBreakerA ?? ''}` : other ? signature(other) : ''}`;
};

export function protectionReport(p: Project, opts: ProtectionOptions): ProtectionReport {
  const settings = protectionSettings(p);
  const param = (rule: string, key: string) => {
    const v = ruleParam(opts.profile, p.rulesOverrides, rule, key);
    return typeof v === 'number' && v > 0 ? v : null;
  };
  const cMin = param('PROTECTION.DISCONNECT', 'voltageFactorMin');
  const margin = param('PROTECTION.DISCONNECT', 'measuredMargin');
  const cMax = param('PROTECTION.BREAKING', 'voltageFactorMax');
  const tn = p.network.startsWith('TN');
  const sizing = new Map(cableSizing(p, opts).rows.map((r) => [r.deviceId, r]));
  const cables = new Map(opts.cables.filter((c) => c.kind === 'power').map((c) => [c.deviceId, c]));

  const parentOf = (panelId: Id): { parent: Id; breaker: PanelDevice | null } | null => {
    const panel = p.panels[panelId];
    if (!panel) return null;
    const t = cableTerminal(p, panel.deviceId);
    const pd = t ? p.panelDevices[t.panelDeviceId] : undefined;
    const parent = pd?.panelId ?? panelFeeder(p, panel.deviceId)?.parent.id;
    return parent ? { parent, breaker: pd ?? null } : null;
  };
  const roots = Object.values(p.panels).filter((x) => !parentOf(x.id));

  /** Údaje kabelu potřebné pro odpor; null = něco chybí. */
  const cable = (deviceId: Id) => {
    const r: CableSizingRow | undefined = sizing.get(deviceId);
    const missing: ProtectionGap[] = [];
    if (!r || r.lengthM === null) missing.push('length');
    if (cables.get(deviceId)?.findings.includes('heightUnknown')) missing.push('height');
    if (r && r.sectionMm2 === null) missing.push('section');
    if (r && !(r.material && r.insulation)) missing.push('material');
    const ok =
      r && !missing.length && r.lengthM !== null && r.sectionMm2 !== null && r.material
        ? {
            lengthM: r.lengthM,
            sectionMm2: r.sectionMm2,
            rho: RESISTIVITY[r.material],
            insulation: r.insulation!,
            phases: r.phases,
          }
        : null;
    return { ok, missing, type: r?.cableType ?? null };
  };

  // ---------------------------------------------------------------- smyčka po trase k prvku

  interface Loop {
    /** Známá část smyčky, Ω. */
    ohm: number;
    missing: ProtectionGap[];
  }
  const loops = new Map<Id, Loop>();
  const visiting = new Set<Id>();
  const panelLoop = (panelId: Id | undefined): Loop => {
    const panel = panelId ? p.panels[panelId] : undefined;
    if (!panel) return { ohm: 0, missing: ['feed'] };
    if (!roots.includes(panel)) return loopAt(panel.deviceId);
    // víc rozvaděčů bez přívodu: není jisté, kterému údaj o síti patří
    if (roots.length > 1) return { ohm: 0, missing: ['feed'] };
    const s = settings.loopOhm;
    if (!s) return { ohm: 0, missing: ['supplyLoop'] };
    // měří se za studena, proto stejná rezerva jako u měření na konci obvodu
    if (s.basis === 'measured')
      return margin === null
        ? { ohm: s.value, missing: ['limit'] }
        : { ohm: s.value * margin, missing: [] };
    return { ohm: s.value, missing: [] };
  };
  const loopAt = (id: Id): Loop => {
    const done = loops.get(id);
    if (done) return done;
    if (visiting.has(id)) return { ohm: 0, missing: ['feed'] };
    visiting.add(id);
    const link = connectionOfDevice(p, id);
    const above = link
      ? link.to.kind === 'device'
        ? loopAt(link.to.deviceId)
        : panelLoop(p.panelDevices[link.to.panelDeviceId]?.panelId)
      : panelLoop(panelFeeder(p, id)?.parent.id);
    const own: Loop = { ohm: 0, missing: [] };
    // propojka v rámečku nemá vlastní kabel
    if (sizing.has(id) || !link || !isAssemblyBridge(p, link)) {
      const c = cable(id);
      own.missing.push(...c.missing);
      // zelenožlutá žíla je v označení (CYKY-J, 3G2,5); bez ní se ochranný vodič nepředpokládá
      if (c.type && !/-J\b|\dG\d/i.test(c.type)) own.missing.push('pe');
      if (c.ok) own.ohm = cableLoopOhm({ ...c.ok, resistivity: c.ok.rho.hot[c.ok.insulation] });
    }
    const out = { ohm: above.ohm + own.ohm, missing: uniq([...above.missing, ...own.missing]) };
    visiting.delete(id);
    loops.set(id, out);
    return out;
  };

  /** Prvky a přívody za každým jističem. */
  const behind = new Map<Id, { ids: Id[]; feeder: boolean }>();
  for (const r of sizing.values()) {
    if (r.kind === 'led') continue;
    const t = cableTerminal(p, r.deviceId);
    const pd = t ? p.panelDevices[t.panelDeviceId] : undefined;
    const guard = pd && t && pd.kind === 'knxActuator' ? channelBreaker(p, pd, t.channel) : pd;
    if (!guard) continue;
    const g = behind.get(guard.id) ?? { ids: [], feeder: false };
    g.ids.push(r.deviceId);
    g.feeder ||= r.kind === 'feeder';
    behind.set(guard.id, g);
  }

  const loopCheck = (pd: PanelDevice): LoopCheck | null => {
    const load = behind.get(pd.id);
    if (!load) return null;
    let worst = { ohm: 0, missing: [] as ProtectionGap[] };
    let deviceId: Id | null = null;
    for (const id of load.ids) {
      const l = loopAt(id);
      if (deviceId === null || l.ohm > worst.ohm) {
        worst = { ohm: l.ohm, missing: worst.missing };
        deviceId = id;
      }
      worst.missing.push(...l.missing.filter((m) => !worst.missing.includes(m)));
    }
    const complete = worst.missing.length === 0;
    const mult = TRIP_MULTIPLE[(pd.characteristic ?? '').trim().toUpperCase()];
    const breakerGaps: ProtectionGap[] = [];
    if (pd.ratedCurrentA === null) breakerGaps.push('rating');
    if (mult === undefined) breakerGaps.push('characteristic');
    const breakerA = mult && pd.ratedCurrentA ? mult * pd.ratedCurrentA : null;
    const rcd = pd.kind === 'rcbo' ? pd : pd.rcdId ? p.panelDevices[pd.rcdId] : undefined;
    // v síti TN-C chránič použít nejde
    const rcdA =
      rcd?.residualMa && p.network !== 'TN-C' ? (RCD_MULTIPLE * rcd.residualMa) / 1000 : null;
    const slowAllowed = load.feeder || (pd.ratedCurrentA ?? 0) > FAST_FINAL_MAX_A;
    const doc = settings.loopOhm;

    /** Vyhodnotí smyčku; neúplná je jen dolní mez, prokáže tedy jen nesplnění. */
    const judge = (ohm: number, full: boolean, k: number | null, gaps: ProtectionGap[]) => {
      const max = (a: number | null) => (a === null || k === null ? null : (k * p.voltageV) / a);
      const fits = (m: number | null) => m !== null && ohm <= m + EPS;
      const byBreaker = max(breakerA);
      const byRcd = max(rcdA);
      const base = [
        ...(tn ? [] : (['network'] as const)),
        ...(k === null ? (['limit'] as const) : []),
      ];
      const via = fits(byBreaker) ? 'breaker' : fits(byRcd) ? 'rcd' : null;
      const used = via === 'rcd' ? 'rcd' : ('breaker' as const);
      const out = {
        via: via as LoopCheck['via'],
        tripA: used === 'rcd' ? rcdA : breakerA,
        max: used === 'rcd' ? byRcd : byBreaker,
      };
      if (base.length) return { ...out, via: null, status: 'unknown' as const, missing: base };
      if (via && full) return { ...out, status: 'ok' as const, missing: [] };
      if (via) return { ...out, status: 'unknown' as const, missing: gaps };
      const open: ProtectionGap[] = [...breakerGaps];
      if (rcd && rcd.residualMa === null) open.push('residual');
      if (slowAllowed && !open.length) open.push('tripCurve');
      return open.length
        ? { ...out, status: 'unknown' as const, missing: uniq([...gaps, ...open]) }
        : { ...out, status: 'over' as const, missing: gaps };
    };
    const calc = judge(worst.ohm, complete, cMin, worst.missing);
    const own = pd.protection?.measuredLoop;
    const meas = own ? judge(own.ohm, true, margin === null ? null : 1 / margin, []) : null;

    let status: ProtectionStatus = calc.status;
    let pick = calc;
    let basis: LoopCheck['basis'] = calc.status === 'unknown' ? null : 'calculated';
    if (meas && calc.status !== 'over' && meas.status !== 'unknown') {
      pick = meas;
      status = meas.status;
      basis = 'measured';
    } else if (calc.status === 'ok' && doc && !verified(doc)) status = 'unverified';
    // obě meze patří ke stejnému způsobu vypnutí, ať jdou porovnat
    const tripA = pick.tripA;
    const ikMinA =
      complete && cMin !== null && worst.ohm > 0 ? (cMin * p.voltageV) / worst.ohm : null;
    return {
      status,
      basis,
      deviceId,
      calculatedOhm: worst.ohm > 0 ? worst.ohm : null,
      complete,
      measuredOhm: own?.ohm ?? null,
      maxOhm: tripA && cMin !== null ? (cMin * p.voltageV) / tripA : null,
      maxMeasuredOhm: tripA && margin !== null ? p.voltageV / (margin * tripA) : null,
      tripA,
      via: pick.via,
      ikMinA,
      shortCircuitSlow: pick.via === 'rcd' && breakerA !== null,
      missing: status === 'unverified' ? ['source'] : status === 'ok' ? [] : uniq(pick.missing),
    };
  };

  // ---------------------------------------------------------------- největší zkratový proud

  interface Short {
    ka: number | null;
    exact: boolean;
    missing: ProtectionGap[];
  }
  const shorts = new Map<Id, Short & { ohm: number }>();
  const shortAt = (panelId: Id): Short & { ohm: number } => {
    const done = shorts.get(panelId);
    if (done) return done;
    const none = { ka: null, exact: false, ohm: 0 };
    shorts.set(panelId, { ...none, missing: ['feed'] });
    const up = parentOf(panelId);
    const s = settings.shortCircuitKa;
    let out: Short & { ohm: number };
    if (!up)
      out =
        roots.length > 1
          ? { ...none, missing: ['feed'] }
          : s
            ? { ka: s.value, exact: true, ohm: 0, missing: [] }
            : { ...none, missing: ['supplyShort'] };
    else {
      const above = shortAt(up.parent);
      const c = cable(p.panels[panelId]!.deviceId);
      const missing = uniq([
        ...above.missing,
        ...c.missing,
        ...(up.breaker ? [] : ['feed' as const]),
      ]);
      if (above.ka === null || !s) out = { ...none, missing: above.missing };
      else if (!c.ok || !up.breaker || c.ok.phases === null || cMax === null)
        out = {
          ...above,
          exact: false,
          missing: uniq([
            ...missing,
            ...(c.ok && c.ok.phases === null ? (['rating'] as const) : []),
            ...(cMax === null ? (['limit'] as const) : []),
          ]),
        };
      else {
        const wires = c.ok.phases === 1 ? 2 : 1;
        const ohm = above.ohm + (wires * c.ok.rho.cold * c.ok.lengthM) / c.ok.sectionMm2;
        const u = cMax * p.voltageV;
        const net = u / (s.value * 1000);
        out = {
          ka: u / Math.hypot(net, ohm) / 1000,
          exact: above.exact,
          ohm,
          missing: above.missing,
        };
      }
    }
    shorts.set(panelId, out);
    return out;
  };
  const shortVerified = settings.shortCircuitKa !== null && verified(settings.shortCircuitKa);

  // ---------------------------------------------------------------- předřazené jištění

  const upstreamOf = (
    panelId: Id,
  ): { id: Id | 'main'; label: string; ratedA: number | null } | ProtectionGap => {
    const up = parentOf(panelId);
    if (!up) return p.mainBreakerA ? { id: 'main', label: '', ratedA: p.mainBreakerA } : 'upstream';
    return up.breaker && isBreaker(up.breaker)
      ? {
          id: up.breaker.id,
          label: terminalLabel(p, { panelDeviceId: up.breaker.id, channel: 1 }),
          ratedA: up.breaker.ratedCurrentA,
        }
      : 'feed';
  };
  /** Doklad k současnému předřazenému přístroji; `stale` = patří k jiné dvojici. */
  const linkOf = (pd: PanelDevice, up: Id | 'main') => {
    const l = pd.protection?.upstream;
    if (!l) return null;
    return l.id === up && l.pair === pairOf(p, pd, up) ? l : ('stale' as const);
  };
  const documentedKa = (pd: PanelDevice) => {
    if (pd.breakingKa === null) return false;
    if (pd.protection?.breaking?.ka === pd.breakingKa) return true;
    const model = pd.modelCode
      ? extraProducts(p).find((m) => m.catalog === 'din' && m.code === pd.modelCode)
      : undefined;
    return (
      model?.catalog === 'din' &&
      model.parameters.breakingKa === pd.breakingKa &&
      !!(model.datasheetUrl || model.sourceUrl)
    );
  };

  const breakingCheck = (pd: PanelDevice): BreakingCheck => {
    const short = shortAt(pd.panelId);
    const up = upstreamOf(pd.panelId);
    const link = typeof up === 'string' ? null : linkOf(pd, up.id);
    const backup = link && link !== 'stale' ? link.backupKa : null;
    const out = {
      ikMaxKa: short.ka,
      exact: short.exact,
      breakingKa: pd.breakingKa,
      backupKa: null as number | null,
    };
    const { ka } = short;
    const missing = [...short.missing];
    if (pd.breakingKa === null && !(ka !== null && backup !== null && backup >= ka))
      return { ...out, status: 'unknown', missing: uniq([...missing, 'breaking']) };
    if (ka === null) return { ...out, status: 'unknown', missing };
    const alone = pd.breakingKa !== null && pd.breakingKa + EPS >= ka;
    if (alone || (backup !== null && backup + EPS >= ka)) {
      const ok = shortVerified && (!alone || documentedKa(pd));
      return {
        ...out,
        backupKa: alone ? null : backup,
        status: ok ? 'ok' : 'unverified',
        missing: ok ? [] : ['source'],
      };
    }
    return short.exact
      ? { ...out, status: 'over', missing: [] }
      : { ...out, status: 'unknown', missing };
  };

  const selectivityCheck = (pd: PanelDevice): SelectivityCheck => {
    const up = upstreamOf(pd.panelId);
    if (typeof up === 'string')
      return { status: 'unknown', upstreamId: null, upstream: null, limitKa: null, missing: [up] };
    const out = { upstreamId: up.id, upstream: up.label || null, limitKa: null as number | null };
    // stejný nebo menší předřazený jistič nemůže být selektivní při přetížení
    if (up.ratedA !== null && pd.ratedCurrentA !== null && pd.ratedCurrentA >= up.ratedA)
      return { ...out, status: 'over', missing: [] };
    const link = linkOf(pd, up.id);
    if (!link || link === 'stale')
      return { ...out, status: 'unknown', missing: [link ? 'stale' : 'maker'] };
    if (link.selectiveToKa === null) return { ...out, status: 'ok', missing: [] };
    out.limitKa = link.selectiveToKa;
    const short = shortAt(pd.panelId);
    if (short.ka === null) return { ...out, status: 'unknown', missing: short.missing };
    if (link.selectiveToKa + EPS >= short.ka)
      return shortVerified
        ? { ...out, status: 'ok', missing: [] }
        : { ...out, status: 'unverified', missing: ['source'] };
    return short.exact
      ? { ...out, status: 'over', missing: [] }
      : { ...out, status: 'unknown', missing: short.missing };
  };

  const devices = Object.values(p.panelDevices).filter((pd) => p.panels[pd.panelId]);
  const label = (pd: PanelDevice) => terminalLabel(p, { panelDeviceId: pd.id, channel: 1 });
  const breakers = devices.filter(isBreaker).map((pd): BreakerProtection => ({
    panelDeviceId: pd.id,
    panelId: pd.panelId,
    label: label(pd),
    rating: `${pd.characteristic ?? ''}${pd.ratedCurrentA ?? '?'}`,
    loop: loopCheck(pd),
    breaking: breakingCheck(pd),
    selectivity: selectivityCheck(pd),
  }));

  // ---------------------------------------------------------------- přepěťové ochrany

  const rank = (pd: PanelDevice) => {
    const type = pd.protection?.spd?.type;
    return type ? SPD_TYPES.indexOf(type) : null;
  };
  const all = devices.filter((pd) => pd.kind === 'spd');
  /** Nejbližší SPD směrem ke zdroji: hrubší v témže rozvaděči, jinak v nadřazených. */
  const spdAbove = (pd: PanelDevice): PanelDevice | null => {
    const last = (list: PanelDevice[]) =>
      [...list].sort((a, b) => (rank(b) ?? -1) - (rank(a) ?? -1) || cmp(a.label, b.label))[0] ??
      null;
    const own = rank(pd);
    const here =
      own === null
        ? null
        : last(all.filter((x) => x.panelId === pd.panelId && (rank(x) ?? own) < own));
    if (here) return here;
    const seen = new Set<Id>([pd.panelId]);
    for (let up = parentOf(pd.panelId); up && !seen.has(up.parent); up = parentOf(up.parent)) {
      const { parent } = up;
      seen.add(parent);
      const found = last(all.filter((x) => x.panelId === parent));
      if (found) return found;
    }
    return null;
  };
  const spds = all.map((pd): SpdProtection => {
    const data = pd.protection?.spd ?? null;
    const short = shortAt(pd.panelId);
    const above = spdAbove(pd);
    const up = upstreamOf(pd.panelId);
    const fuseA = data?.fuseA ?? (typeof up === 'string' ? null : up.ratedA);
    const failed: SpdProtection['failed'] = [];
    const missing: ProtectionGap[] = [];
    let documented = true;
    if (!data) missing.push('spdData');
    else {
      documented = data.source !== null;
      if (data.maxFuseA === null || data.isccrKa === null) missing.push('spdData');
      if (fuseA === null) missing.push(typeof up === 'string' ? up : 'rating');
      else if (data.maxFuseA !== null && fuseA > data.maxFuseA + EPS) failed.push('fuse');
      if (short.ka === null) missing.push(...short.missing);
      else if (data.isccrKa !== null) {
        if (data.isccrKa + EPS >= short.ka) documented &&= shortVerified;
        else if (short.exact) failed.push('isccr');
        else missing.push(...short.missing);
      }
    }
    if (above) {
      const l = pd.protection?.spdUpstream;
      if (!l) missing.push('spdCoordination');
      else if (l.id !== above.id || l.pair !== pairOf(p, pd, above.id)) missing.push('stale');
      else if (!l.coordinated) failed.push('coordination');
    }
    return {
      panelDeviceId: pd.id,
      panelId: pd.panelId,
      label: label(pd),
      status: failed.length
        ? 'over'
        : missing.length
          ? 'unknown'
          : documented
            ? 'ok'
            : 'unverified',
      data,
      fuseA,
      ikMaxKa: short.ka,
      upstreamId: above?.id ?? null,
      upstream: above ? label(above) : null,
      failed,
      missing: uniq(missing.length || failed.length || documented ? missing : ['source']),
    };
  });
  const order = (
    a: { label: string; panelDeviceId: Id },
    b: { label: string; panelDeviceId: Id },
  ) => cmp(a.label, b.label) || (a.panelDeviceId < b.panelDeviceId ? -1 : 1);
  return { settings, breakers: breakers.sort(order), spds: spds.sort(order) };
}

const num = (v: number | null) =>
  v === null ? '?' : String(Math.round(v * 100) / 100).replace('.', ',');

/** Nálezy: prokázané nesplnění po přístrojích, neposouzené a nedoložené souhrnem za pravidlo. */
export function protectionFindings(report: ProtectionReport): (Omit<Finding, 'severity'> & {
  severity: 'info' | null;
})[] {
  const out: ReturnType<typeof protectionFindings> = [];
  const add = (ruleId: string, code: string, id: Id, params: Finding['params']) =>
    out.push({ ruleId, severity: null, code, params, entity: { kind: 'panelDevice', id } });
  for (const b of report.breakers) {
    const { loop, breaking, selectivity } = b;
    if (loop?.status === 'over')
      add(
        'PROTECTION.DISCONNECT',
        loop.basis === 'measured' ? 'measuredLoopOver' : 'loopOver',
        b.panelDeviceId,
        loop.basis === 'measured'
          ? { label: b.label, ohm: num(loop.measuredOhm), max: num(loop.maxMeasuredOhm) }
          : { label: b.label, ohm: num(loop.calculatedOhm), max: num(loop.maxOhm) },
      );
    if (breaking.status === 'over')
      add('PROTECTION.BREAKING', 'breakingOver', b.panelDeviceId, {
        label: b.label,
        ka: num(breaking.breakingKa),
        ik: num(breaking.ikMaxKa),
      });
    if (selectivity.status === 'over')
      add(
        'PROTECTION.SELECTIVITY',
        selectivity.limitKa === null ? 'selectivityRating' : 'selectivityPartial',
        b.panelDeviceId,
        { label: b.label, ka: num(selectivity.limitKa), ik: num(breaking.ikMaxKa) },
      );
  }
  const spdCode = { fuse: 'spdFuse', isccr: 'spdIsccr', coordination: 'spdUncoordinated' } as const;
  for (const s of report.spds)
    for (const f of s.failed)
      add('PROTECTION.SPD', spdCode[f], s.panelDeviceId, {
        label: s.label,
        fuse: num(s.fuseA),
        maxFuse: num(s.data?.maxFuseA ?? null),
        ka: num(s.data?.isccrKa ?? null),
        ik: num(s.ikMaxKa),
        upstream: s.upstream ?? '?',
      });
  const open = (ruleId: string, statuses: ProtectionStatus[]) => {
    const count = statuses.filter((s) => s === 'unknown' || s === 'unverified').length;
    if (count)
      out.push({
        ruleId,
        severity: 'info',
        code: 'protectionUnknown',
        params: { count, total: statuses.length },
        entity: { kind: 'rule', ruleId },
      });
  };
  open(
    'PROTECTION.DISCONNECT',
    report.breakers.flatMap((b) => b.loop?.status ?? []),
  );
  open(
    'PROTECTION.BREAKING',
    report.breakers.map((b) => b.breaking.status),
  );
  open(
    'PROTECTION.SELECTIVITY',
    report.breakers.map((b) => b.selectivity.status),
  );
  open(
    'PROTECTION.SPD',
    report.spds.map((s) => s.status),
  );
  return out;
}

// ---------------------------------------------------------------- příkazy

/** Údaje o síti v hlavním rozvaděči; null hodnotu zruší. */
export const setProtection = defineCommand<ProtectionSettingsPatch>(
  'project.setProtection',
  (d, changes, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Údaje o síti zadává uživatel.');
    const next = protectionSettingsSchema.parse({
      ...DEFAULT_PROTECTION,
      ...d.protection,
      ...changes,
    });
    if (next.loopOhm || next.shortCircuitKa) d.protection = next;
    else delete d.protection;
  },
  protectionSettingsPatch,
);

/** Měření a doklady výrobce u jističe nebo SPD. */
export const setDeviceProtection = defineCommand<{
  panelDeviceId: Id;
  changes: DeviceProtectionPatch;
}>(
  'panelDevice.setProtection',
  (d, { panelDeviceId, changes }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Měření a doklady zadává uživatel.');
    const pd = d.panelDevices[panelDeviceId];
    if (!pd) throw new CommandError(`Přístroj ${panelDeviceId} neexistuje.`);
    if (pd.locked) throw new CommandError(`${pd.label} je zamčený.`);
    const spdKeys = changes.spd || changes.spdUpstream;
    const breakerKeys = changes.breaking || changes.measuredLoop || changes.upstream;
    if (spdKeys && pd.kind !== 'spd') throw new CommandError(`${pd.label} není přepěťová ochrana.`);
    if (breakerKeys && !isBreaker(pd)) throw new CommandError(`${pd.label} není jistič.`);
    const other = (id: Id, ok: (x: PanelDevice) => boolean, what: string) => {
      const x = d.panelDevices[id] as PanelDevice | undefined;
      if (!x || id === panelDeviceId || !ok(x))
        throw new CommandError(`Předřazený ${what} neexistuje.`);
    };
    const next: DeviceProtection = { ...pd.protection };
    for (const key of ['breaking', 'measuredLoop', 'spd'] as const) {
      const v = changes[key];
      if (v === null) delete next[key];
      else if (v !== undefined) Object.assign(next, { [key]: v });
    }
    pd.protection = next;
    // podoba dvojice se bere až po změně vlastních údajů
    const pair = (id: Id | 'main') => pairOf(d as Project, pd as PanelDevice, id);
    const { upstream, spdUpstream } = changes;
    if (upstream === null) delete next.upstream;
    else if (upstream) {
      if (upstream.id !== 'main') other(upstream.id, isBreaker, 'jistič');
      next.upstream = { ...upstream, pair: pair(upstream.id) };
    }
    if (spdUpstream === null) delete next.spdUpstream;
    else if (spdUpstream) {
      other(spdUpstream.id, (x) => x.kind === 'spd', 'SPD');
      next.spdUpstream = { ...spdUpstream, pair: pair(spdUpstream.id) };
    }
    if (Object.keys(next).length) pd.protection = next;
    else delete pd.protection;
    // přístroj s měřením nebo dokladem automatický návrh nesmí smazat
    pd.origin = 'manual';
  },
  z.strictObject({
    panelDeviceId: z.string().refine((v): v is Id => isId(v), 'Neplatné ID'),
    changes: deviceProtectionPatch,
  }),
);
