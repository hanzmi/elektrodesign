import { type EarthJointKind, type Id, type Project, earthMaterialKey } from '@ed/core';
import { foundationTakeoff, pipeAssemblies } from '@ed/geometry';
import { earthingNetwork } from '@ed/services';
import { earthMaterials } from './earthing-cut';
import { foundationMarks } from './foundation-marks';
import type { FoundationPart } from './project-bom';

/** Část základů nebo uzemnění, na kterou jde přejít podle značky z montážního listu. */
export interface MarkedPart {
  id: Id;
  mark: string;
  name: string;
  what: 'strip' | 'run' | 'blocks' | 'mesh' | 'conductor' | 'lead' | 'pipe' | EarthJointKind;
  floorId: Id | null;
  part: FoundationPart;
}

const at = (kind: FoundationPart['kind'], id: Id): FoundationPart => ({ kind, id, stage: null });

/** Všechny značené části; značky jsou stejné jako na listech a v nákupním sešitu. */
export function markedParts(p: Project): MarkedPart[] {
  const f = p.foundation;
  const earthed = Object.values(p.routes).some((r) => r.discipline === 'earthing');
  const out: MarkedPart[] = pipeAssemblies(p).flatMap(({ run, parts }) =>
    parts.map((x) => ({
      ...{ id: x.part.id, mark: x.mark, name: x.product.name, what: 'pipe', floorId: run.floorId },
      part: at('pipe', x.part.id),
    })),
  );
  if (!f && !earthed) return out;
  const marks = foundationMarks(p);
  if (f) {
    const { floorId, strips } = foundationTakeoff(p);
    const names = new Map(f.strips.map((x) => [x.id, x.name]));
    for (const x of f.strips)
      out.push({
        ...{ id: x.id, mark: marks.strip(x.id), name: x.name, what: 'strip', floorId },
        part: at('strip', x.id),
      });
    for (const { strip, runs } of strips)
      for (const r of runs)
        out.push({
          ...{ id: r.id, mark: marks.run(strip.id, r.id), what: 'run', floorId },
          name: strip.name,
          part: { ...at('strip', strip.id), runId: r.id },
        });
    for (const x of f.blockWalls)
      out.push({
        ...{ id: x.id, mark: marks.wall(x.id), what: 'blocks', floorId },
        name: (x.place.kind === 'strip' && names.get(x.place.stripId)) || '',
        part: at('blocks', x.id),
      });
    for (const x of f.meshes)
      out.push({
        ...{ id: x.id, mark: marks.mesh(x.id), name: x.name, what: 'mesh', floorId },
        part: at('mesh', x.id),
      });
  }
  if (!earthed) return out;
  const { edges, joints, leads } = earthingNetwork(p);
  for (const material of earthMaterials(p)) {
    const key = earthMaterialKey(material);
    const e = edges.find((x) => x.material && earthMaterialKey(x.material) === key)!;
    const floorId = p.routeNodes[e.a]?.floorId ?? null;
    out.push({
      ...{ id: e.id, mark: marks.conductor(material), name: material, what: 'conductor', floorId },
      part: { ...at('earthing', e.id), id: null },
    });
  }
  for (const x of joints)
    out.push({
      ...{ id: x.nodeId, mark: marks.joint(x.nodeId), what: x.kind, floorId: x.at.floorId },
      name: [...new Set(x.materials.filter(Boolean))].join(' + '),
      part: at('earthing', x.nodeId),
    });
  for (const x of p.earthwork?.leads ?? []) {
    const end = leads.find((v) => v.id === x.id)?.endNodeId;
    const floorId = (end && p.routeNodes[end]?.floorId) || null;
    out.push({
      ...{ id: x.id, mark: marks.lead(x.id), name: x.name, what: 'lead', floorId },
      part: at('earthing', x.id),
    });
  }
  return out;
}

/** Značka kusu patří k části před pomlčkou: B1-R2-3 k B1, S1-T2 k S1. */
export const markOfPiece = (query: string) =>
  /^([bsz]\d+)-[rt]?\d+(?:-\d+)?$/i.exec(query.trim())?.[1] ?? null;
