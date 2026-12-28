import { extraProducts } from '@ed/catalog';
import type { RackDevice, RackDeviceKind } from '@ed/core';

/** Skupina po sobě jdoucích portů: počet, rychlost Mb/s, nejvyšší výkon PoE portu W. */
type Ports = { n: number; mbps: number; sfp?: true; poe?: true; poeW?: number };
const rj = (n: number, mbps: number, poeW?: number): Ports => ({
  n,
  mbps,
  ...(poeW ? { poe: true, poeW } : {}),
});
const sfp = (n: number, mbps = 10000): Ports => ({ n, mbps, sfp: true });

export interface RackModel {
  code: string;
  name?: string | undefined;
  manufacturer: string;
  kind: RackDeviceKind;
  heightU: number;
  ports: number;
  poeBudgetW: number | null;
  portSettings: NonNullable<RackDevice['portSettings']>;
  datasheetUrl?: string | null | undefined;
  priceCzk?: number | null | undefined;
  depthMm?: number | null | undefined;
  /** Nejvyšší vlastní příkon bez výkonu odevzdaného přes PoE, W. */
  powerW?: number | null | undefined;
  /** Stolní přístroj bez úchytů do racku, potřebuje polici. */
  desktop?: boolean | undefined;
  driveBays?: number | undefined;
  /** UPS: výkon a doby zálohy, které uvádí výrobce. */
  ups?: { maxW: number; runtimes: { loadW: number; minutes: number }[] } | undefined;
}

type Extra = Pick<RackModel, 'depthMm' | 'powerW' | 'desktop' | 'driveBays' | 'ups'> & {
  heightU?: number;
  poeBudgetW?: number;
};
/**
 * UniFi podle listů techspecs.ui.com (28. 12. 2026). List neuvádí čísla portů, pořadí je podle
 * jeho výčtu: nejdřív RJ45, pak SFP. Hloubka je rozměr, který není šířkou 19″ ani výškou v U.
 */
function model(
  code: string,
  kind: RackDeviceKind,
  section: string,
  groups: Ports[],
  { heightU = 1, poeBudgetW, ...extra }: Extra,
): RackModel {
  const portSettings = groups
    .flatMap((g) => Array.from({ length: g.n }, () => g))
    .map((g, i) => ({
      port: i + 1,
      sfp: !!g.sfp,
      poe: !!g.poe,
      speedMbps: g.mbps,
      ...(g.poeW ? { poeW: g.poeW } : {}),
    }));
  return {
    code,
    manufacturer: 'Ubiquiti',
    kind,
    heightU,
    ports: portSettings.length,
    poeBudgetW: poeBudgetW ?? null,
    datasheetUrl: `https://techspecs.ui.com/unifi/${section}/${code.toLowerCase().replace('.', '-')}`,
    portSettings,
    ...extra,
  };
}
const usw = (code: string, groups: Ports[], extra: Extra) =>
  model(code, 'switch', 'switching', groups, extra);
const gateway = (code: string, groups: Ports[], extra: Extra) =>
  model(code, 'router', 'cloud-gateways', groups, extra);

export const unifiModels: RackModel[] = [
  usw('USW-16-PoE', [rj(8, 1000, 32), rj(8, 1000), sfp(2, 1000)], {
    depthMm: 200,
    powerW: 18,
    poeBudgetW: 42,
  }),
  usw('USW-24-PoE', [rj(16, 1000, 32), rj(8, 1000), sfp(2, 1000)], {
    depthMm: 200,
    powerW: 25,
    poeBudgetW: 95,
  }),
  usw('USW-48-PoE', [rj(32, 1000, 32), rj(16, 1000), sfp(4, 1000)], {
    depthMm: 285,
    powerW: 45,
    poeBudgetW: 195,
  }),
  usw('USW-Pro-24-PoE', [rj(16, 1000, 30), rj(8, 1000, 60), sfp(2)], {
    depthMm: 285,
    powerW: 50,
    poeBudgetW: 400,
  }),
  usw('USW-Pro-48-PoE', [rj(40, 1000, 32), rj(8, 1000, 60), sfp(4)], {
    depthMm: 400,
    powerW: 60,
    poeBudgetW: 600,
  }),
  usw('USW-Pro-Max-16-PoE', [rj(12, 1000, 32), rj(4, 2500, 60), sfp(2)], {
    depthMm: 160,
    powerW: 25,
    poeBudgetW: 180,
  }),
  usw('USW-Pro-Max-24-PoE', [rj(8, 1000, 32), rj(8, 1000, 60), rj(8, 2500, 60), sfp(2)], {
    depthMm: 325,
    powerW: 50,
    poeBudgetW: 400,
  }),
  usw(
    'USW-Pro-Max-48-PoE',
    [rj(24, 1000, 32), rj(8, 1000, 64), rj(8, 2500, 32), rj(8, 2500, 64), sfp(4)],
    { depthMm: 400, powerW: 100, poeBudgetW: 720 },
  ),
  usw('USW-Enterprise-8-PoE', [rj(8, 2500, 32), sfp(2)], {
    depthMm: 248,
    powerW: 30,
    poeBudgetW: 120,
    desktop: true,
  }),
  usw('USW-Enterprise-24-PoE', [rj(12, 1000, 32), rj(12, 2500, 32), sfp(2)], {
    depthMm: 325,
    powerW: 60,
    poeBudgetW: 400,
  }),
  usw('USW-Enterprise-48-PoE', [rj(48, 2500, 32), sfp(4)], {
    depthMm: 400,
    powerW: 150,
    poeBudgetW: 720,
  }),
  usw('USW-Aggregation', [sfp(8)], { depthMm: 120, powerW: 36 }),
  usw('USW-Pro-Aggregation', [sfp(28), sfp(4, 25000)], { depthMm: 325, powerW: 100 }),
  usw('USW-Flex-Mini', [rj(5, 1000)], { depthMm: 70, powerW: 2.5, desktop: true }),
  usw('USW-Flex-2.5G-5', [rj(5, 2500)], { depthMm: 90, powerW: 6.4, desktop: true }),
  usw('USW-Flex-2.5G-8', [rj(8, 2500), rj(1, 10000), sfp(1)], {
    depthMm: 76,
    powerW: 14,
    desktop: true,
  }),
  // rozpočet PoE závisí na napájení (16 až 196 W), proto zůstává neznámý
  usw('USW-Flex-2.5G-8-PoE', [rj(8, 2500, 64), rj(1, 10000), sfp(1)], {
    depthMm: 99.4,
    powerW: 17,
    desktop: true,
  }),
  gateway('UDM-Pro', [rj(9, 1000), sfp(2)], { depthMm: 285.6, powerW: 33 }),
  // list uvádí PoE do 30 W, ale ne na kterém z osmi portů, výkon portu proto chybí
  gateway('UDM-SE', [{ ...rj(8, 1000), poe: true }, rj(1, 2500), sfp(2)], {
    depthMm: 285.6,
    powerW: 50,
    poeBudgetW: 180,
  }),
  gateway('UDM-Pro-Max', [rj(8, 1000), rj(1, 2500), sfp(2)], { depthMm: 285.6, powerW: 60 }),
  gateway('UCG-Ultra', [rj(4, 1000), rj(1, 2500)], { depthMm: 127.6, powerW: 6.2, desktop: true }),
  gateway('UCG-Max', [rj(5, 2500)], { depthMm: 127.6, powerW: 16.1, desktop: true }),
  // jeden port má PoE, list neuvádí který
  gateway('UCG-Fiber', [rj(4, 2500), rj(1, 10000), sfp(2)], {
    depthMm: 127.6,
    powerW: 29.4,
    poeBudgetW: 30,
    desktop: true,
  }),
  model('UNVR', 'nvr', 'physical-security', [rj(1, 1000), sfp(1)], {
    depthMm: 325,
    powerW: 100,
    driveBays: 4,
  }),
  model('UNVR-Pro', 'nvr', 'physical-security', [rj(1, 1000), sfp(1)], {
    heightU: 2,
    depthMm: 325,
    powerW: 160,
    driveBays: 7,
  }),
  // list uvádí jen příkon s připojenou zátěží, vlastní spotřeba chybí
  model('USP-RPS', 'rps', 'accessories', [rj(1, 1000)], { depthMm: 325.6 }),
  model('UPS-2U', 'ups', 'accessories', [], {
    heightU: 2,
    depthMm: 300,
    ups: {
      maxW: 1000,
      runtimes: [
        { loadW: 500, minutes: 8 },
        { loadW: 1000, minutes: 2.3 },
      ],
    },
  }),
];

export function rackModels(project: { catalogItems: readonly { code: string }[] }): RackModel[] {
  return [...unifiModels, ...extraProducts(project).filter((m) => m.catalog === 'rack')];
}
