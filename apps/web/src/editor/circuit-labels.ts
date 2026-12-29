import type { Id } from '@ed/core';
import { circuitLabels } from '@ed/electrical';
import { useMemo } from 'react';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';

/** Štítky obvodů prvků (RP/FA20.1, …) pro aktuální projekt. */
export function useCircuitLabels(): Map<Id, string> {
  const project = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  return useMemo(
    () =>
      circuitLabels(project, (id) => {
        const d = project.devices[id];
        return d ? (byCode.get(d.catalogCode)?.category ?? null) : null;
      }),
    [project, byCode],
  );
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
