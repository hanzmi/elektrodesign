import type { Project, PvPanel, PvString, PvTracker } from '@ed/core';
import { resolveEnergy } from './energy';

/** Teplota článku při zkušebních podmínkách STC, °C. */
const STC_C = 25;

export type PvStringIssue =
  /** Chybí údaj z katalogového listu panelu, střídače nebo teplota. */
  | 'missingPanel'
  | 'missingInverter'
  | 'missingTemperature'
  | 'noField'
  | 'noTracker'
  /** Napětí naprázdno v mrazu přesahuje mez střídače nebo panelu. */
  | 'overMaxDc'
  | 'overPanelSystem'
  /** Pracovní napětí mimo rozsah MPPT. */
  | 'aboveMppt'
  | 'belowMppt';
export interface PvStringResult {
  string: PvString;
  panels: number;
  /** Napětí naprázdno při nejnižší teplotě, V. */
  vocMaxV: number | null;
  /** Pracovní napětí při nejnižší a nejvyšší teplotě, V. */
  vmpMaxV: number | null;
  vmpMinV: number | null;
  /** Kolik panelů v sérii vyhoví napětí; null = chybí podklady. */
  allowed: { min: number; max: number } | null;
  issues: PvStringIssue[];
}
export type PvTrackerIssue =
  | 'overCurrent'
  | 'overIsc'
  /** Stringy vedle sebe s různým počtem panelů nebo z různých ploch. */
  | 'mixed'
  | 'missingCurrent';
export interface PvTrackerResult {
  tracker: PvTracker;
  strings: number;
  impA: number | null;
  iscA: number | null;
  issues: PvTrackerIssue[];
}
export interface PvWiring {
  strings: PvStringResult[];
  trackers: PvTrackerResult[];
  /** Panely na střeše proti panelům ve stringech. */
  fields: { id: string; placed: number; wired: number }[];
}

/** Napětí jednoho panelu při teplotě článku; pracovní napětí z výkonu a proudu. */
const factor = (pct: number | undefined, c: number) =>
  pct === undefined ? null : 1 + (pct / 100) * (c - STC_C);
const times = (...values: (number | null | undefined)[]) =>
  values.reduce<number | null>((a, b) => (a == null || b == null ? null : a * b), 1);

function panelVolts(panel: PvPanel | undefined, c: number | undefined) {
  if (!panel || c === undefined) return { voc: null, vmp: null };
  const [p, i] = [factor(panel.pmaxPct, c), factor(panel.iscPct, c)];
  return {
    voc: times(panel.vocV, factor(panel.vocPct, c)),
    vmp: times(panel.vmpV, p === null || !i ? null : p / i),
  };
}

/** Zapojení panelů do stringů proti mezím střídače. Meze a teploty zadává uživatel. */
export function pvWiring(p: Project): PvWiring {
  const { set, fields } = resolveEnergy(p);
  const { panel, inverter } = set;
  const cold = panelVolts(panel, set.cellMinC);
  const hot = panelVolts(panel, set.cellMaxC);
  const trackers = inverter?.trackers ?? [];
  const strings = (set.strings ?? []).map((s): PvStringResult => {
    const tracker = trackers.find((t) => t.id === s.trackerId);
    const issues: PvStringIssue[] = [];
    if (!set.pv?.some((f) => f.id === s.fieldId) && !fields.some((f) => f.field.id === s.fieldId))
      issues.push('noField');
    if (!tracker) issues.push('noTracker');
    if (set.cellMinC === undefined || set.cellMaxC === undefined) issues.push('missingTemperature');
    else if ([cold.voc, cold.vmp, hot.vmp].includes(null)) issues.push('missingPanel');
    if (tracker && (!inverter?.maxDcV || tracker.minV === undefined || tracker.maxV === undefined))
      issues.push('missingInverter');
    const [vocMaxV, vmpMaxV, vmpMinV] = [cold.voc, cold.vmp, hot.vmp].map((v) =>
      times(v, s.count),
    ) as [number | null, number | null, number | null];
    const over = (v: number | null, limit: number | undefined) =>
      v !== null && limit !== undefined && v > limit;
    if (over(vocMaxV, inverter?.maxDcV)) issues.push('overMaxDc');
    if (over(vocMaxV, panel?.maxSystemV)) issues.push('overPanelSystem');
    if (over(vmpMaxV, tracker?.maxV)) issues.push('aboveMppt');
    if (vmpMinV !== null && tracker?.minV !== undefined && vmpMinV < tracker.minV)
      issues.push('belowMppt');
    const complete =
      cold.voc && cold.vmp && hot.vmp && inverter?.maxDcV && tracker?.minV && tracker.maxV;
    return {
      string: s,
      panels: s.count * s.parallel,
      vocMaxV,
      vmpMaxV,
      vmpMinV,
      allowed: complete
        ? {
            min: Math.ceil(tracker.minV! / hot.vmp! - 1e-9),
            max: Math.floor(
              Math.min(
                inverter.maxDcV! / cold.voc!,
                (panel?.maxSystemV ?? Infinity) / cold.voc!,
                tracker.maxV! / cold.vmp!,
              ) + 1e-9,
            ),
          }
        : null,
      issues,
    };
  });
  return {
    strings,
    trackers: trackers.map((tracker): PvTrackerResult => {
      const own = strings.filter((s) => s.string.trackerId === tracker.id);
      const parallel = own.reduce((n, s) => n + s.string.parallel, 0);
      const warm = set.cellMaxC === undefined ? null : factor(panel?.iscPct, set.cellMaxC);
      // proud s teplotou roste, rozhoduje nejteplejší stav
      const impA = times(panel?.impA, warm, parallel);
      const iscA = times(panel?.iscA, warm, parallel);
      const issues: PvTrackerIssue[] = [];
      if (own.length) {
        if (impA === null || iscA === null || !tracker.maxA) issues.push('missingCurrent');
        if (impA !== null && tracker.maxA !== undefined && impA > tracker.maxA)
          issues.push('overCurrent');
        if (iscA !== null && tracker.maxIscA !== undefined && iscA > tracker.maxIscA)
          issues.push('overIsc');
        const kinds = new Set(own.map((s) => `${s.string.count}/${s.string.fieldId}`));
        if (kinds.size > 1) issues.push('mixed');
      }
      return { tracker, strings: parallel, impA, iscA, issues };
    }),
    fields: fields.flatMap(({ field, layout }) =>
      layout
        ? [
            {
              id: field.id,
              placed: layout.count,
              wired: strings.reduce(
                (n, s) => n + (s.string.fieldId === field.id ? s.panels : 0),
                0,
              ),
            },
          ]
        : [],
    ),
  };
}
