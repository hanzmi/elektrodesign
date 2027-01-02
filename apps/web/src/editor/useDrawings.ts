import type { Project } from '@ed/core';
import type { BuildingSet } from '@ed/electrical';
import { useEffect, useState } from 'react';
import type { DrawingsReply, DrawingsRequest } from '../compute/drawings.worker';
import { useCatalog } from '../catalog';
import type { SetExport, SetExportOptions } from '../export/drawing-set';
import { portLabels } from '../export/floor-drawing';
import { tableFor, useRoutingOptions } from './routing';
import { useExportJob } from './useExportJob';

const start = (q: DrawingsRequest, onReply: (r: DrawingsReply) => void) => {
  const w = new Worker(new URL('../compute/drawings.worker.ts', import.meta.url), {
    type: 'module',
  });
  w.onmessage = (e: MessageEvent<DrawingsReply>) => onReply(e.data);
  w.onerror = (e) => onReply({ kind: 'error', message: e.message });
  w.postMessage(q);
  return w;
};

/** Sada kreslená na pozadí. Do překreslení zůstává vidět předchozí, označená jako stará. */
export function useDrawingSet(p: Project) {
  const [state, setState] = useState<{
    project: Project | null;
    set: BuildingSet | null;
    error: string | null;
  }>({ project: null, set: null, error: null });
  useEffect(() => {
    const w = start({ kind: 'draw', project: p }, (r) => {
      if (r.kind === 'set') setState({ project: p, set: r.set, error: null });
      if (r.kind === 'error') setState((s) => ({ ...s, project: p, error: r.message }));
    });
    return () => w.terminate();
  }, [p]);
  return { set: state.set, error: state.error, stale: state.project !== p };
}

/** Export sady na pozadí; stáhne se jen celý soubor ke stejné podobě návrhu. */
export function useDrawingExport(save: (file: SetExport, o: SetExportOptions) => void) {
  const { byCode } = useCatalog();
  const opts = useRoutingOptions();
  return useExportJob<SetExportOptions, SetExport>((project, options, reply) => {
    const ports = options.trades?.some((x) => x === 'lowVoltage' || x === 'all')
      ? portLabels(tableFor(project, opts).rows)
      : new Map();
    const codes = new Set(Object.values(project.devices).map((d) => d.catalogCode));
    const items = [...codes].flatMap((c) => byCode.get(c) ?? []);
    return start({ kind: 'export', project, options, items, ports }, (r) => {
      if (r.kind !== 'set') reply(r);
    });
  }, save);
}
