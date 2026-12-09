import { type Project, ROUTE_LAYINGS, type RouteLaying } from '@ed/core';

/**
 * Váhy vedení (M4 Q23). Heuristika hledání cesty, ne hodnoty z norem: výchozí hodnoty jsou
 * v kódu, projekt je může přepsat (`routingWeights`).
 */
export interface RoutingWeights {
  /** Koeficient délky podle typu uložení (klíč `laying.<typ>`). */
  laying: Record<RouteLaying, number>;
  /** Přirážka za průchod stěnou, mm ekvivalentní délky (klíč `wallCrossingMm`). */
  wallCrossingMm: number;
  /** Násobek délky svislého úseku mimo instalační zónu (klíč `outsideZoneFactor`). */
  outsideZoneFactor: number;
  /**
   * Násobek délky vodorovného úseku od prvku k trase (drážka mimo trasu, klíč
   * `stubHorizontalFactor`): kabel má vést po nakreslených trasách, ne napříč místností.
   */
  stubHorizontalFactor: number;
  /** Přirážka za každý kabel už vedený hranou, podíl délky (klíč `occupancyPct`). */
  occupancyPct: number;
}

export const DEFAULT_ROUTING_WEIGHTS: RoutingWeights = {
  laying: Object.fromEntries(ROUTE_LAYINGS.map((l) => [l, 1])) as Record<RouteLaying, number>,
  wallCrossingMm: 2000,
  outsideZoneFactor: 3,
  stubHorizontalFactor: 3,
  occupancyPct: 0.05,
};

export function routingWeights(p: Project): RoutingWeights {
  const o = p.routingWeights;
  const laying = { ...DEFAULT_ROUTING_WEIGHTS.laying };
  for (const l of ROUTE_LAYINGS) {
    const v = o[`laying.${l}`];
    if (v !== undefined) laying[l] = v;
  }
  return {
    laying,
    wallCrossingMm: o['wallCrossingMm'] ?? DEFAULT_ROUTING_WEIGHTS.wallCrossingMm,
    outsideZoneFactor: o['outsideZoneFactor'] ?? DEFAULT_ROUTING_WEIGHTS.outsideZoneFactor,
    stubHorizontalFactor: o['stubHorizontalFactor'] ?? DEFAULT_ROUTING_WEIGHTS.stubHorizontalFactor,
    occupancyPct: o['occupancyPct'] ?? DEFAULT_ROUTING_WEIGHTS.occupancyPct,
  };
}
