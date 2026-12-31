import type { HeatSourceSettings, Project } from '@ed/core';
import { heatLoss } from './heat-loss';
import { WATER_J_KGK } from './water';

/** Výkon zdroje při venkovní teplotě, kW; mimo zadané body se neodhaduje. */
export function sourceCapacity(points: HeatSourceSettings['points'], t: number): number | null {
  const list = [...(points ?? [])].sort((a, b) => a.outdoorC - b.outdoorC);
  if (list.length === 1) return list[0]!.kw;
  for (let i = 1; i < list.length; i++) {
    const [a, b] = [list[i - 1]!, list[i]!];
    if (t < a.outdoorC || t > b.outdoorC) continue;
    return a.kw + ((b.kw - a.kw) * (t - a.outdoorC)) / (b.outdoorC - a.outdoorC);
  }
  return null;
}

export type HeatSourceInput =
  /** Ztráta některé místnosti nebo venkovní teplota chybí. */
  | 'loss'
  | 'points'
  /** Body výkonu nepokrývají návrhovou venkovní teplotu. */
  | 'range'
  | 'season'
  | 'factor'
  | 'water';
export interface HeatSourceReport {
  /** Součet ztrát místností při návrhové teplotě, kW. */
  loadKw: number | null;
  /** Střední vnitřní teplota podle objemu místností. */
  indoorC: number | null;
  capacityKw: number | null;
  /** Kolik výkonu chybí při návrhové teplotě, kW. */
  shortKw: number | null;
  /** Chybějící výkon pokryje záložní zdroj; null = není co pokrývat nebo chybí zadání. */
  backupOk: boolean | null;
  /** Venkovní teplota, od které zdroj sám nestačí; null = stačí i při návrhové, nebo chybí body. */
  bivalenceC: number | null;
  /** Roční teplo na vytápění a teplou vodu, kWh. */
  heatingKwh: number | null;
  waterKwh: number | null;
  /** Energie, kterou zdroj za rok spotřebuje, kWh. */
  inputKwh: number | null;
  /** Doba ohřevu celého zásobníku teplé vody při návrhové venkovní teplotě, h. */
  tankHours: number | null;
  /** Jak dlouho nádrž pokryje ztrátu při návrhové venkovní teplotě, h. */
  bufferHours: number | null;
  missing: HeatSourceInput[];
}

/** Teplo na ohřev vody, kWh; 1 l vody = 1 kg. */
const waterHeatKwh = (litres: number, kelvin: number) => (litres * WATER_J_KGK * kelvin) / 3.6e6;

export function heatSource(p: Project, losses = heatLoss(p).rooms): HeatSourceReport {
  const s = p.heat?.source ?? {};
  const outdoorC = p.heat?.outdoorC ?? null;
  const missing: HeatSourceInput[] = [];
  const known = losses.filter((r) => r.totalW !== null && r.tempC !== null);
  const complete = losses.length > 0 && known.length === losses.length && outdoorC !== null;
  // zisk od teplejší místnosti je ztrátou té teplejší, do součtu proto patří i záporné hodnoty
  const loadKw = complete
    ? Math.max(
        0,
        known.reduce((sum, r) => sum + r.totalW!, 0),
      ) / 1000
    : null;
  const volume = known.reduce((sum, r) => sum + r.volumeM3, 0);
  const indoorC = complete
    ? known.reduce((sum, r) => sum + r.tempC! * r.volumeM3, 0) / volume
    : null;
  if (!complete) missing.push('loss');
  if (!s.points?.length) missing.push('points');

  const capacityKw = outdoorC === null ? null : sourceCapacity(s.points, outdoorC);
  if (s.points?.length && outdoorC !== null && capacityKw === null) missing.push('range');
  const shortKw = loadKw === null || capacityKw === null ? null : Math.max(0, loadKw - capacityKw);

  let bivalenceC: number | null = null;
  if (shortKw && indoorC !== null && indoorC > outdoorC!) {
    const spare = (t: number) => {
      const kw = sourceCapacity(s.points, t);
      return kw === null ? null : kw - (loadKw! * (indoorC - t)) / (indoorC - outdoorC!);
    };
    // mezi body je výkon i potřeba přímka, průsečík je proto přesný
    const stops = [
      outdoorC!,
      ...s.points!.map((x) => x.outdoorC).filter((t) => t > outdoorC! && t < indoorC),
      indoorC,
    ].sort((a, b) => a - b);
    for (let i = 1; i < stops.length && bivalenceC === null; i++) {
      const [a, b] = [spare(stops[i - 1]!), spare(stops[i]!)];
      if (a !== null && b !== null && a < 0 && b >= 0)
        bivalenceC = stops[i - 1]! + ((stops[i]! - stops[i - 1]!) * -a) / (b - a);
    }
  }

  const heatingKwh =
    loadKw === null ||
    indoorC === null ||
    indoorC <= outdoorC! ||
    s.seasonDays === undefined ||
    s.seasonMeanC === undefined
      ? null
      : ((24 * loadKw * s.seasonDays * Math.max(0, indoorC - s.seasonMeanC)) /
          (indoorC - outdoorC!)) *
        (s.correction ?? 1);
  if (s.seasonDays === undefined || s.seasonMeanC === undefined) missing.push('season');
  const kelvin = s.hotC === undefined || s.coldC === undefined ? null : s.hotC - s.coldC;
  const waterKwh =
    s.waterLitres === 0
      ? 0
      : s.waterLitres === undefined || kelvin === null
        ? null
        : 365 * waterHeatKwh(s.waterLitres, kelvin);
  if (waterKwh === null) missing.push('water');
  if (s.seasonFactor === undefined) missing.push('factor');
  return {
    loadKw,
    indoorC,
    capacityKw,
    shortKw,
    backupOk: !shortKw || s.backupKw === undefined ? null : s.backupKw >= shortKw - 1e-9,
    bivalenceC,
    heatingKwh,
    waterKwh,
    inputKwh:
      heatingKwh === null || waterKwh === null || s.seasonFactor === undefined
        ? null
        : (heatingKwh + waterKwh) / s.seasonFactor,
    tankHours:
      s.tankL === undefined || kelvin === null || !capacityKw
        ? null
        : waterHeatKwh(s.tankL, kelvin) / capacityKw,
    bufferHours:
      s.bufferL === undefined || s.bufferK === undefined || !loadKw
        ? null
        : waterHeatKwh(s.bufferL, s.bufferK) / loadKw,
    missing,
  };
}
