import type { IfcAPI } from 'web-ifc';
import type { IfcMesh, IfcMeshGroup } from './format';

/** empty = bez těles, size = víc trojúhelníků, než 3D a sdílení unese, format = nečitelný soubor. */
export type IfcMeshErrorCode = 'empty' | 'size' | 'format';
export class IfcMeshError extends Error {
  constructor(readonly code: IfcMeshErrorCode) {
    super(code);
    this.name = 'IfcMeshError';
  }
}

/** Sdílená příloha smí mít 40 MB i se šifrováním. */
const MAX_BYTES = 38 * 1024 * 1024;

const channel = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, '0');

/** Tělesa všech prvků souboru přes web-ifc (včetně řezů, BRep, sítí a opakovaných tvarů). */
export function readIfcMesh(api: IfcAPI, bytes: Uint8Array): IfcMesh {
  interface Part {
    type: string;
    color: string;
    opacity: number;
    points: number[][];
    indices: number[][];
    vertices: number;
  }
  const parts = new Map<string, Part>();
  const min: IfcMesh['min'] = [Infinity, Infinity, Infinity];
  const max: IfcMesh['max'] = [-Infinity, -Infinity, -Infinity];
  let total = 0;
  let model = -1;
  try {
    model = api.OpenModel(bytes);
  } catch {
    throw new IfcMeshError('format');
  }
  if (model < 0) throw new IfcMeshError('format');
  try {
    api.StreamAllMeshes(model, (mesh) => {
      // chyba uvnitř zpětného volání by neprošla přes wasm, kontroluje se až po něm
      if (total > MAX_BYTES) return;
      const type = api.GetNameFromTypeCode(api.GetLineType(model, mesh.expressID)).toUpperCase();
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const placed = mesh.geometries.get(i);
        const geometry = api.GetGeometry(model, placed.geometryExpressID);
        const v = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
        const index = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize());
        const m = placed.flatTransformation;
        // vrchol má polohu a normálu, šest čísel; výstup je v metrech, osa y nahoru
        const points: number[] = [];
        for (let k = 0; k < v.length; k += 6)
          for (let axis = 0; axis < 3; axis++) {
            const c =
              1000 *
              (m[axis]! * v[k]! +
                m[axis + 4]! * v[k + 1]! +
                m[axis + 8]! * v[k + 2]! +
                m[axis + 12]!);
            points.push(c);
            min[axis] = Math.min(min[axis]!, c);
            max[axis] = Math.max(max[axis]!, c);
          }
        const { x, y, z, w } = placed.color;
        const color = `#${channel(x)}${channel(y)}${channel(z)}`;
        const key = `${type}|${color}|${w}`;
        let part = parts.get(key);
        if (!part) {
          part = { type, color, opacity: w, points: [], indices: [], vertices: 0 };
          parts.set(key, part);
        }
        const base = part.vertices;
        part.points.push(points);
        part.indices.push(Array.from(index, (n) => n + base));
        part.vertices += points.length / 3;
        total += (points.length + index.length) * 4;
        geometry.delete();
      }
    });
  } finally {
    api.CloseModel(model);
  }
  if (total > MAX_BYTES) throw new IfcMeshError('size');
  if (total === 0 || !min.every(Number.isFinite)) throw new IfcMeshError('empty');
  const origin = min.map((v) => Math.round(v)) as IfcMesh['origin'];
  const groups = [...parts.values()].map((p): IfcMeshGroup => {
    const positions = new Float32Array(p.vertices * 3);
    let at = 0;
    for (const chunk of p.points) for (const v of chunk) positions[at] = v - origin[at++ % 3]!;
    return {
      type: p.type,
      color: p.color,
      opacity: p.opacity,
      positions,
      indices: Uint32Array.from(p.indices.flat()),
    };
  });
  groups.sort((a, b) => a.type.localeCompare(b.type));
  return { origin, min, max, groups };
}
