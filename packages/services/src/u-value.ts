import {
  type Construction,
  type HeatAssembly,
  type HeatLayer,
  type HeatSettings,
  type Id,
  type Project,
  type Wall,
  surfaceConstruction,
} from '@ed/core';

/**
 * Součinitel prostupu tepla ze skladby podle ČSN EN ISO 6946: vrstvy v řadě a odpory při přestupu,
 * vrstvy s výztuhou metodou horní a dolní meze. Metoda neplatí pro kovové výztuhy.
 */

/** Odpor při přestupu tepla, m²K/W. Původ hodnot je v docs/OVERENI-NOREM.md. */
export const SURFACE_R = {
  wall: 0.13,
  ceiling: 0.1,
  floor: 0.17,
  /** Vnější povrch na vzduchu. */
  air: 0.04,
} as const;
/** Nad tímto poměrem mezí `R'/R''` metoda neplatí. */
export const MAX_BOUND_RATIO = 1.5;

export type HeatSide = 'wall' | 'floor' | 'ceiling';
export type HeatOuter = NonNullable<HeatAssembly['outer']>;
export interface AssemblyU {
  /** W/m²K; null = některé vrstvě chybí podklad. */
  u: number | null;
  /** Odpor vrstev od interiéru, m²K/W; u vrstvy s výztuhou společný. */
  layers: (number | null)[];
  thicknessMm: number;
  /** Materiály bez λ, každý jednou; prázdný název = nepojmenovaná vrstva. */
  missing: string[];
  /** Některé výztuze chybí podíl na ploše. */
  missingShare: boolean;
  /** Poměr horní a dolní meze odporu; 1 = stejnorodé vrstvy. */
  boundRatio: number;
}

export function assemblyU(
  assembly: HeatAssembly,
  materials: HeatSettings['materials'],
  side: HeatSide,
  outer: HeatOuter,
): AssemblyU {
  const missing = new Set<string>();
  const resistance = (material: string, mm: number): number | null => {
    const lambda = materials?.[material]?.lambda;
    if (lambda === undefined) missing.add(material);
    return lambda === undefined ? null : mm / 1000 / lambda;
  };
  const parts = assembly.layers.map((l) => {
    const main = l.r ?? resistance(l.material, l.thicknessMm);
    const { bridge } = l;
    const other = bridge ? resistance(bridge.material, l.thicknessMm) : null;
    return main === null || (bridge && (other === null || bridge.pct === null))
      ? null
      : bridge?.pct
        ? [
            { share: 1 - bridge.pct / 100, r: main },
            { share: bridge.pct / 100, r: other! },
          ]
        : [{ share: 1, r: main }];
  });
  const joined = (x: { share: number; r: number }[]) =>
    1 / x.reduce((s, y) => s + y.share / y.r, 0);
  const layers = parts.map((x) => x && joined(x));
  const thicknessMm = assembly.layers.reduce((s, l) => s + l.thicknessMm, 0);
  const inside = SURFACE_R[side];
  const outside = outer === 'air' ? SURFACE_R.air : outer === 'room' ? inside : 0;
  let u: number | null = null;
  let boundRatio = 1;
  if (layers.length && layers.every((x) => x !== null)) {
    const low = layers.reduce((s, x) => s + x, inside + outside);
    // horní mez: tepelný tok jen kolmo, každá kombinace materiálů je samostatná cesta
    let paths = [{ share: 1, r: inside + outside }];
    for (const x of parts)
      paths = paths.flatMap((a) => x!.map((b) => ({ share: a.share * b.share, r: a.r + b.r })));
    const high = joined(paths);
    u = 2 / (high + low);
    boundRatio = high / low;
  }
  return {
    u,
    layers,
    thicknessMm,
    missing: [...missing],
    missingShare: assembly.layers.some((l) => l.bridge?.pct === null),
    boundRatio,
  };
}

/** Vrstvy, které stěna nese v modelu: skladba, nebo tvárnice na celou tloušťku. */
export function modelLayers(w: Pick<Wall, 'layers' | 'masonry' | 'thicknessMm'>): HeatLayer[] {
  if (w.layers.length) return w.layers.map((l) => ({ ...l }));
  return w.masonry?.name && Math.abs(w.masonry.depth - w.thicknessMm) < 1
    ? [{ material: w.masonry.name, thicknessMm: w.thicknessMm }]
    : [];
}

/** Skladba podlahy nebo stropu přiřazená podlaží (`floor:ID`, `ceiling:ID`). */
export function surfaceLayers(p: Project, key: string): HeatLayer[] {
  const [side, floorId] = key.split(':');
  if (side !== 'floor' && side !== 'ceiling') return [];
  return (surfaceConstruction(p, floorId as Id, side)?.layers ?? [])
    .filter((l) => l.thicknessMm > 0)
    .map((l) => ({ material: l.name, thicknessMm: l.thicknessMm }));
}

/** U samotné skladby projektu: bez kotev, krokví a dalších tepelných mostů. */
export function constructionU(p: Project, c: Construction): AssemblyU {
  return assemblyU(
    {
      layers: c.layers
        .filter((l) => l.thicknessMm > 0)
        .map((l) => ({ material: l.name, thicknessMm: l.thicknessMm })),
    },
    p.heat?.materials,
    c.kind === 'roof' ? 'ceiling' : c.kind,
    c.kind === 'floor' ? 'ground' : c.kind === 'ceiling' ? 'room' : 'air',
  );
}

/** Co je za konstrukcí, když to uživatel neurčí. */
export function defaultOuter(p: Project, key: string): HeatOuter {
  const [side, floorId] = key.split(':');
  if (side === 'wall') return 'air';
  const z = (id: string) => p.floors[id as keyof Project['floors']]?.elevationMm ?? 0;
  const edge = p.floorOrder.every((id) =>
    side === 'floor' ? z(id) >= z(floorId!) : z(id) <= z(floorId!),
  );
  return !edge ? 'room' : side === 'floor' ? 'ground' : 'air';
}
