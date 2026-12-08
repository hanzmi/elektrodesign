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
