import type { CatalogItem } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import { circuitLabels } from '@ed/electrical';
import { useCatalog } from '../catalog';
import { lastResult } from '../lastResult';
import { useProjectStore } from '../store';

/** Štítky počítá celý dům najednou, proto je pro stejný projekt sdílejí všechna volající místa. */
export const labelsFor = lastResult((project: Project, byCode: ReadonlyMap<string, CatalogItem>) =>
  circuitLabels(
    project,
    (id) => byCode.get(project.devices[id]?.catalogCode ?? '')?.category ?? null,
  ),
);

/** Štítky obvodů prvků (RP/FA20.1, …) pro aktuální projekt. */
export function useCircuitLabels(): Map<Id, string> {
  const project = useProjectStore((s) => s.project);
  return labelsFor(project, useCatalog().byCode);
}

/** Nejdelší označení rozvaděče ve výkresu; celé je ve vlastnostech prvku a v tabulkách. */
const PANEL_CHARS = 12;
/** Štítky do výkresu: dlouhý název rozvaděče by se lámal přes sousední prvky. */
export function shortLabels(labels: ReadonlyMap<Id, string>): Map<Id, string> {
  return new Map(
    [...labels].map(([id, text]) => {
      const cut = text.indexOf('/');
      return [
        id,
        cut > PANEL_CHARS ? `${text.slice(0, PANEL_CHARS - 1).trimEnd()}…${text.slice(cut)}` : text,
      ];
    }),
  );
}
