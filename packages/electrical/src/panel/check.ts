import { dinProduct, panelAccessories } from '@ed/catalog';
import type { Id, PanelDevice, Project } from '@ed/core';
import type { LoadReport } from '../load-balance';
import { cableSizingSettings } from '../cable-sizing';
import { railDevices } from '../dc-fuse';
import { accessoryModules, previewPanelLayout } from './commands';
import { panelCombs } from './conductors';
import { MODULE_WIDTH_MM, railWidth } from './layout';
import type { PanelWiring } from './wiring';

/**
 * Kontrola skříně proti osazení: rozměry, volné místo v řadách, ztrátový výkon a objednací čísla.
 * Údaje přístrojů jsou z technických listů, údaje skříně zadává uživatel podle jejího výrobce.
 * Co chybí, se nedosazuje odhadem: výsledek je pak `unknown` a `missing` vyjmenuje proč.
 */

export type CheckStatus = 'ok' | 'over' | 'unknown';

export interface DimensionCheck {
  axis: 'width' | 'height' | 'depth';
  /** Nejmenší rozměr daný lištou a přístroji, mm; bez místa na přívody, boky a kryty. */
  needMm: number | null;
  haveMm: number | null;
  status: CheckStatus;
  /** Přístroje bez rozměru v technickém listu. */
  missing: string[];
}

export interface LossCheck {
  /** Součet známých ztrát při jmenovitém proudu, W. */
  ratedW: number;
  /** Horní mez v provozu: jističe se známým obvodem podle jeho proudu, ostatní jmenovitě, W. */
  loadW: number;
  /** Největší ztráty, které skříň podle výrobce odvede, W. */
  limitW: number | null;
  /** Oteplení, pro které výrobce limit uvádí, K. */
  riseK: number | null;
  status: CheckStatus;
  missing: string[];
}

export interface PanelCheck {
  panelId: Id;
  label: string;
  rows: { row: number; used: number; free: number }[];
  /** Svorky a držáky z příslušenství, které na liště nemají určené místo, moduly. */
  accessoryModules: number;
  /** Volné moduly po odečtení příslušenství. */
  freeModules: number;
  reserveModules: number;
  dimensions: DimensionCheck[];
  loss: LossCheck;
  order: {
    /** Přístroje bez konkrétního výrobku nebo objednacího čísla. */
    devices: string[];
    accessories: string[];
    /** Skříň má výrobce i typ. */
    enclosure: boolean;
    complete: boolean;
  };
  /** Hřebeny, které zapojení potřebuje: chránič, jističe za ním a délka v modulech. */
  combs: { from: string; to: string[]; poles: number | null; modules: number }[];
}

const byLabel = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });
const name = (d: PanelDevice) => d.label || d.kind;

/** Ztráty přístroje při jmenovitém proudu podle listu, W; null = list je neuvádí. */
export function deviceLossW(p: Project, pd: PanelDevice): number | null {
  const technical = dinProduct(p, pd.modelCode)?.technical;
  if (technical?.powerLossW != null) return technical.powerLossW;
  return technical?.efficiencyPct && pd.dcPowerW
    ? pd.dcPowerW * (100 / technical.efficiencyPct - 1)
    : null;
}

export function panelCheck(
  p: Project,
  panelId: Id,
  { loads, wiring }: { loads: LoadReport; wiring?: PanelWiring },
): PanelCheck {
  const layout = previewPanelLayout(p, panelId);
  const panel = p.panels[panelId]!;
  const e = panel.enclosure;
  const devices = Object.values(p.panelDevices)
    .filter((d) => d.panelId === panelId)
    .sort((a, b) => byLabel(a.label, b.label));
  const technical = (d: PanelDevice) => dinProduct(p, d.modelCode)?.technical;

  // ------------------------------------------------------------------ řady
  // skutečná poloha, nerozmístěné přístroje podle návrhu rozložení
  const rowOf = (x: PanelDevice) => (x.slot ?? layout.slots[x.id])?.row ?? null;
  const onRail = railDevices(p, panelId);
  const rows = Array.from({ length: layout.rows }, (_, row) => {
    const used = onRail.reduce((n, x) => n + (rowOf(x) === row ? railWidth(x) : 0), 0);
    return { row, used, free: layout.modulesPerRow - used };
  });
  const extra = accessoryModules(p, panelId);
  const capacity = layout.rows * layout.modulesPerRow;

  // ------------------------------------------------------------------ rozměry
  const dimension = (
    axis: DimensionCheck['axis'],
    needMm: number,
    haveMm: number | null,
    missing: PanelDevice[],
  ): DimensionCheck => ({
    axis,
    needMm: needMm || null,
    haveMm,
    status:
      haveMm === null || !needMm
        ? 'unknown'
        : needMm > haveMm
          ? 'over'
          : missing.length
            ? 'unknown'
            : 'ok',
    missing: missing.map(name),
  });
  const [w, h, d] = e.dimensionsMm ?? [null, null, null];
  const max = (list: readonly (number | null | undefined)[]) =>
    Math.max(0, ...list.map((v) => v ?? 0));
  const rowHeights = rows.map(({ row }) =>
    max(devices.map((x) => (rowOf(x) === row ? technical(x)?.heightMm : 0))),
  );
  const dimensions = [
    dimension('width', e.modulesPerRow === null ? 0 : e.modulesPerRow * MODULE_WIDTH_MM, w, []),
    dimension(
      'height',
      rowHeights.reduce((n, v) => n + v, 0),
      h,
      devices.filter((x) => !technical(x)?.heightMm || rowOf(x) === null),
    ),
    dimension(
      'depth',
      max(devices.map((x) => technical(x)?.depthMm)),
      d,
      devices.filter((x) => !technical(x)?.depthMm),
    ),
  ];

  // ------------------------------------------------------------------ ztráty
  const cos = cableSizingSettings(p).powerFactor;
  const circuits = new Map(loads.circuits.map((c) => [c.panelDeviceId, c]));
  /** Podíl provozního a jmenovitého proudu; 1 = proud obvodu není spolehlivě známý. */
  const usage = (x: PanelDevice): number => {
    const c = circuits.get(x.id);
    if (!c || !cos || !x.ratedCurrentA || !c.phase) return 1;
    if (c.gaps.some((g) => g !== 'demandFactor')) return 1;
    return c.demandW / ((c.phase === '3f' ? 3 : 1) * p.voltageV * cos) / x.ratedCurrentA;
  };
  let ratedW = 0;
  let loadW = 0;
  const noLoss: string[] = [];
  for (const x of devices) {
    const loss = deviceLossW(p, x);
    if (loss === null) {
      // N a PE můstek nemá jmenovitou ztrátu, kterou by výrobce uváděl
      if (x.kind !== 'terminalN' && x.kind !== 'terminalPe') noLoss.push(name(x));
      continue;
    }
    ratedW += loss;
    // ztráty kontaktů a spouště rostou se čtvercem proudu
    loadW += loss * usage(x) ** 2;
  }
  const limitW = e.maxLossW ?? null;
  const loss: LossCheck = {
    ratedW,
    loadW,
    limitW,
    riseK: e.maxRiseK ?? null,
    status:
      limitW === null
        ? 'unknown'
        : loadW > limitW + 1e-9
          ? 'over'
          : noLoss.length || !devices.length
            ? 'unknown'
            : 'ok',
    missing: noLoss,
  };

  // ------------------------------------------------------------------ objednávka
  const accessories = panelAccessories(p);
  const order = {
    devices: devices.filter((x) => !dinProduct(p, x.modelCode)?.orderCode).map(name),
    accessories: Object.keys(panel.accessories ?? {}).filter((c) => !accessories.get(c)?.orderCode),
    enclosure: !!e.manufacturer && !!e.type,
  };

  return {
    panelId,
    label: panel.label,
    rows,
    accessoryModules: extra,
    freeModules: rows.reduce((n, x) => n + x.free, 0) - extra,
    reserveModules: e.reservePct ? Math.ceil((capacity * e.reservePct) / 100) : 0,
    dimensions,
    loss,
    order: {
      ...order,
      complete: order.enclosure && !order.devices.length && !order.accessories.length,
    },
    combs: wiring
      ? panelCombs(wiring, devices).map((c) => ({
          from: name(c.from),
          to: c.to.map(name),
          poles: c.phases.every(Boolean) ? c.phases.length : null,
          modules: [c.from, ...c.to].reduce((n, x) => n + railWidth(x), 0),
        }))
      : [],
  };
}
