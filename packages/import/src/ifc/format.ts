/**
 * Model IFC pro 3D: trojúhelníky sloučené podle typu prvku a barvy. Osy jsou jako ve 3D pohledu
 * (x, výška, y projektu dolů), jednotky mm. Uložený model se zobrazí bez knihovny web-ifc.
 */
export interface IfcMeshGroup {
  /** Typ IFC, např. IFCROOF. */
  type: string;
  /** #rrggbb */
  color: string;
  opacity: number;
  /** x, y, z vrcholů od počátku modelu. */
  positions: Float32Array;
  indices: Uint32Array;
}
export interface IfcMesh {
  /** Počátek vrcholů; drží přesnost u staveb daleko od nuly. */
  origin: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  groups: IfcMeshGroup[];
}

const MAGIC = 0x314d4649; // IFM1

export function encodeIfcMesh(m: IfcMesh): Uint8Array<ArrayBuffer> {
  const json = JSON.stringify({
    origin: m.origin,
    min: m.min,
    max: m.max,
    groups: m.groups.map((g) => ({
      type: g.type,
      color: g.color,
      opacity: g.opacity,
      positions: g.positions.length,
      indices: g.indices.length,
    })),
  });
  const head = new TextEncoder().encode(json.padEnd(json.length + 4));
  const size = head.length - (head.length % 4);
  const out = new Uint8Array(
    8 + size + m.groups.reduce((s, g) => s + g.positions.byteLength + g.indices.byteLength, 0),
  );
  new Uint32Array(out.buffer, 0, 2).set([MAGIC, size]);
  out.set(head.subarray(0, size), 8);
  let at = 8 + size;
  for (const g of m.groups)
    for (const a of [g.positions, g.indices]) {
      out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at);
      at += a.byteLength;
    }
  return out;
}

/** null = poškozený nebo cizí soubor. */
export function decodeIfcMesh(bytes: Uint8Array): IfcMesh | null {
  try {
    const buffer = bytes.slice().buffer;
    const [magic, size] = new Uint32Array(buffer, 0, 2);
    if (magic !== MAGIC) return null;
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size))) as Omit<
      IfcMesh,
      'groups'
    > & {
      groups: {
        type: string;
        color: string;
        opacity: number;
        positions: number;
        indices: number;
      }[];
    };
    let at = 8 + size!;
    const groups = head.groups.map((g) => {
      const positions = new Float32Array(buffer, at, g.positions);
      at += positions.byteLength;
      const indices = new Uint32Array(buffer, at, g.indices);
      at += indices.byteLength;
      if (indices.some((i) => i * 3 >= positions.length)) throw new RangeError();
      return { type: g.type, color: g.color, opacity: g.opacity, positions, indices };
    });
    return { origin: head.origin, min: head.min, max: head.max, groups };
  } catch {
    return null;
  }
}
