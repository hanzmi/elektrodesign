import type { EnergyDay, EnergySettings, Project } from '@ed/core';
import { type EnergyDayResult, STEP_H, pvPower, resolveEnergy, simulateDay } from './energy';

export type EnergyYearIssue =
  /** Chybí měsíční výroba. */
  | 'noYield'
  /** Panely ani vlastní výroba, ze které by šel vzít průběh dne. */
  | 'noShape'
  | 'noLoads'
  | 'noPrices'
  | 'noInvest';
export interface EnergyMonth {
  month: number;
  days: number;
  pvKwh: number;
  loadKwh: number;
  importKwh: number;
  exportKwh: number;
  /** Výroba nad povolený přetok a nad výkon střídače. */
  curtailedKwh: number;
  clippedKwh: number;
  /** Odběr, jaký by byl bez panelů a baterie. */
  importWithoutKwh: number;
  costKc: number | null;
  costWithoutKc: number | null;
}
export interface EnergyYearResult {
  months: EnergyMonth[];
  total: Omit<EnergyMonth, 'month' | 'days'>;
  selfUsePct: number | null;
  selfSufficiencyPct: number | null;
  /** Úspora za rok po odečtení ročních nákladů. */
  savingKc: number | null;
  paybackYears: number | null;
  issues: EnergyYearIssue[];
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const hourlyOf = (steps: readonly number[]) =>
  Array.from({ length: 24 }, (_, h) => {
    const n = 1 / STEP_H;
    return steps.slice(h * n, (h + 1) * n).reduce((s, v) => s + v, 0) / n;
  });

/** Jeden průměrný den měsíce; baterie začíná tam, kde den skončí. */
function typicalDay(set: EnergySettings, day: EnergyDay): EnergyDayResult {
  const capacity = set.battery?.usableKwh ?? 0;
  let result = simulateDay(set, { ...day, startSocPct: set.battery?.reservePct ?? 0 });
  for (let i = 0; i < 10 && capacity; i++) {
    const drift = Math.abs(result.socEndKwh - result.socStartKwh);
    if (drift < 0.001) break;
    result = simulateDay(set, {
      ...day,
      startSocPct: Math.min(100, Math.max(0, (100 * result.socEndKwh) / capacity)),
    });
  }
  return result;
}

/** Bilance roku po měsících z průměrných dní, ceny a prostá návratnost bez růstu cen. */
export function energyYear(p: Project): EnergyYearResult | null {
  const { set } = resolveEnergy(p);
  const year = set.year;
  if (!year) return null;
  const issues: EnergyYearIssue[] = [];
  if (!year.pvKwh) issues.push('noYield');
  if (!set.pv?.length || set.latitude === undefined) issues.push('noShape');
  if (!set.loads?.length) issues.push('noLoads');
  if (!year.buyKc || year.sellKc === undefined) issues.push('noPrices');
  if (!year.investKc) issues.push('noInvest');
  const open = { ...set, inverter: undefined };
  const cost = (r: EnergyDayResult) =>
    year.buyKc && year.sellKc !== undefined
      ? r.steps.reduce(
          (s, x) =>
            s +
            STEP_H *
              (x.gridKw > 0
                ? x.gridKw * year.buyKc![Math.floor(x.hour)]!
                : x.gridKw * year.sellKc!),
          0,
        )
      : null;
  const months = DAYS.map((days, i): EnergyMonth => {
    const share = (year.loadPct?.[i] ?? 100) / 100;
    const scaled: EnergySettings = {
      ...set,
      loads: set.loads?.map((l) =>
        l.kind === 'profile'
          ? { ...l, hourlyKw: l.hourlyKw.map((v) => v * share) }
          : { ...l, kwh: l.kwh * share },
      ),
    };
    const base: EnergyDay = { id: String(i), name: '', month: i + 1, day: 15, skyPct: 100 };
    // průběh dne z polohy Slunce, množství ze zadaného měsíce
    const shape =
      set.latitude === undefined ? new Array<number>(24).fill(0) : hourlyOf(pvPower(open, base));
    const sum = shape.reduce((s, v) => s + v, 0);
    const k = sum && year.pvKwh ? year.pvKwh[i]! / days / sum : 0;
    const pvKw = shape.map((v) => v * k);
    const r = typicalDay(scaled, { ...base, pvKw });
    const bare = typicalDay(
      { ...scaled, battery: undefined },
      { ...base, pvKw: pvKw.map(() => 0) },
    );
    const clipped = pvKw.reduce((s, v) => s + Math.max(0, v - (set.inverter?.acKw ?? Infinity)), 0);
    const [own, without] = [cost(r), cost(bare)];
    return {
      month: i + 1,
      days,
      pvKwh: r.pvKwh * days,
      loadKwh: r.loadKwh * days,
      importKwh: r.importKwh * days,
      exportKwh: r.exportKwh * days,
      curtailedKwh: r.curtailedKwh * days,
      clippedKwh: clipped * days,
      importWithoutKwh: bare.importKwh * days,
      costKc: own === null ? null : own * days,
      costWithoutKc: without === null ? null : without * days,
    };
  });
  const sum = (key: Exclude<keyof EnergyMonth, 'month' | 'days' | 'costKc' | 'costWithoutKc'>) =>
    months.reduce((s, m) => s + m[key], 0);
  const kc = (key: 'costKc' | 'costWithoutKc') =>
    months.reduce<number | null>((s, m) => (s === null || m[key] === null ? null : s + m[key]), 0);
  const total = {
    pvKwh: sum('pvKwh'),
    loadKwh: sum('loadKwh'),
    importKwh: sum('importKwh'),
    exportKwh: sum('exportKwh'),
    curtailedKwh: sum('curtailedKwh'),
    clippedKwh: sum('clippedKwh'),
    importWithoutKwh: sum('importWithoutKwh'),
    costKc: kc('costKc'),
    costWithoutKc: kc('costWithoutKc'),
  };
  const ready = !issues.some((x) => x === 'noYield' || x === 'noShape' || x === 'noLoads');
  const savingKc =
    ready && total.costKc !== null && total.costWithoutKc !== null
      ? total.costWithoutKc - total.costKc - (year.yearlyKc ?? 0)
      : null;
  return {
    months,
    total,
    selfUsePct:
      total.pvKwh > 0 ? 100 * (1 - (total.exportKwh + total.curtailedKwh) / total.pvKwh) : null,
    selfSufficiencyPct:
      total.loadKwh > 0 ? Math.max(0, 100 * (1 - total.importKwh / total.loadKwh)) : null,
    savingKc,
    paybackYears:
      savingKc !== null && savingKc > 0 && year.investKc ? year.investKc / savingKc : null,
    issues,
  };
}
