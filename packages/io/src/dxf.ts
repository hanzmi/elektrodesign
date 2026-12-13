/**
 * Zápis výkresu do DXF R12 (AC1009, ASCII) bez knihovny (M8d, Q57). Souřadnice v mm, osa y
 * nahoru (převod z listu dělá volající). Znaky mimo ASCII jako `\U+XXXX` (AutoCAD i další CAD).
 */

export interface DxfLayer {
  name: string;
  /** Barva AutoCAD (ACI, 1–255). */
  color: number;
}

export type DxfEntity =
  | {
      kind: 'line';
      layer: string;
      pts: [number, number][];
      closed?: boolean;
      /** Výplň (stěny v řezu, plné značky) – trojúhelníky SOLID. */
      fill?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'circle';
      layer: string;
      x: number;
      y: number;
      r: number;
      fill?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'text';
      layer: string;
      x: number;
      y: number;
      text: string;
      size: number;
      /** Úhel ve stupních proti směru hodinových ručiček. */
      angle: number;
      anchor: 'start' | 'middle' | 'end';
    };

export interface DxfDocument {
  layers: readonly DxfLayer[];
  /** Vzor čárkování v mm modelu (kladné = čára, záporné = mezera). */
  dash: readonly number[];
  entities: readonly DxfEntity[];
}

const num = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return String(Object.is(r, -0) ? 0 : r);
};

/** Text pro DXF R12: znaky mimo ASCII jako \U+XXXX, bez zalomení. */
export function dxfText(s: string): string {
  let out = '';
  for (const ch of s.replace(/[\r\n]+/g, ' ')) {
    const c = ch.codePointAt(0)!;
    out += c < 128 ? ch : `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return out;
}

export function writeDxf(doc: DxfDocument): string {
  const out: string[] = [];
  const g = (code: number, value: string | number) =>
    out.push(String(code).padStart(3, ' '), typeof value === 'number' ? num(value) : value);

  const all: [number, number][] = [];
  for (const e of doc.entities) {
    if (e.kind === 'line') all.push(...e.pts);
    else if (e.kind === 'circle') all.push([e.x - e.r, e.y - e.r], [e.x + e.r, e.y + e.r]);
    else all.push([e.x, e.y]);
  }
  const ext: [number, number, number, number] = all.length
    ? [
        Math.min(...all.map((q) => q[0])),
        Math.min(...all.map((q) => q[1])),
        Math.max(...all.map((q) => q[0])),
        Math.max(...all.map((q) => q[1])),
      ]
    : [0, 0, 0, 0];

  // HEADER
  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$ACADVER');
  g(1, 'AC1009');
  g(9, '$EXTMIN');
  g(10, ext[0]);
  g(20, ext[1]);
  g(9, '$EXTMAX');
  g(10, ext[2]);
  g(20, ext[3]);
  g(9, '$LTSCALE');
  g(40, 1);
  g(0, 'ENDSEC');

  // TABLES: typy čar, vrstvy, styl písma
  g(0, 'SECTION');
  g(2, 'TABLES');
  g(0, 'TABLE');
  g(2, 'LTYPE');
  g(70, 2);
  const ltype = (name: string, desc: string, pattern: readonly number[]) => {
    g(0, 'LTYPE');
    g(2, name);
    g(70, 0);
    g(3, desc);
    g(72, 65);
    g(73, pattern.length);
    g(
      40,
      pattern.reduce((a, b) => a + Math.abs(b), 0),
    );
    for (const d of pattern) g(49, d);
  };
  ltype('CONTINUOUS', 'Solid line', []);
  ltype('DASHED', 'Dashed __ __ __', doc.dash);
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, doc.layers.length);
  for (const l of doc.layers) {
    g(0, 'LAYER');
    g(2, l.name);
    g(70, 0);
    g(62, l.color);
    g(6, 'CONTINUOUS');
  }
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'STYLE');
  g(70, 1);
  g(0, 'STYLE');
  g(2, 'STANDARD');
  g(70, 0);
  g(40, 0);
  g(41, 1);
  g(50, 0);
  g(71, 0);
  g(42, 2.5);
  g(3, 'txt');
  g(4, '');
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  // ENTITIES
  g(0, 'SECTION');
  g(2, 'ENTITIES');
  const head = (type: string, layer: string, dashed?: boolean) => {
    g(0, type);
    g(8, layer);
    if (dashed) g(6, 'DASHED');
  };
  const solid = (
    layer: string,
    a: [number, number],
    b: [number, number],
    c: [number, number],
    d = c,
  ) => {
    head('SOLID', layer);
    // pořadí rohů SOLID: 1, 2, 4, 3 („cik-cak“)
    g(10, a[0]);
    g(20, a[1]);
    g(11, b[0]);
    g(21, b[1]);
    g(12, d[0]);
    g(22, d[1]);
    g(13, c[0]);
    g(23, c[1]);
  };
  const fillPolygon = (layer: string, pts: [number, number][]) => {
    if (pts.length === 4) {
      solid(layer, pts[0]!, pts[1]!, pts[2]!, pts[3]!);
      return;
    }
    if (pts.length === 3) {
      solid(layer, pts[0]!, pts[1]!, pts[2]!);
      return;
    }
    // vějíř z těžiště (mnohoúhelníky výkresu jsou hvězdicové)
    const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length;
    const cy = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    for (let i = 0; i < pts.length; i++)
      solid(layer, [cx, cy], pts[i]!, pts[(i + 1) % pts.length]!);
  };
  for (const e of doc.entities) {
    if (e.kind === 'line') {
      if (e.fill && e.pts.length >= 3) fillPolygon(e.layer, e.pts);
      if (e.pts.length === 2 && !e.closed) {
        head('LINE', e.layer, e.dashed);
        g(10, e.pts[0]![0]);
        g(20, e.pts[0]![1]);
        g(11, e.pts[1]![0]);
        g(21, e.pts[1]![1]);
        continue;
      }
      head('POLYLINE', e.layer, e.dashed);
      g(66, 1);
      g(10, 0);
      g(20, 0);
      g(70, e.closed ? 1 : 0);
      for (const [x, y] of e.pts) {
        head('VERTEX', e.layer);
        g(10, x);
        g(20, y);
      }
      head('SEQEND', e.layer);
    } else if (e.kind === 'circle') {
      if (e.fill) {
        const n = 16;
        const pts: [number, number][] = [];
        for (let i = 0; i < n; i++) {
          const a = (2 * Math.PI * i) / n;
          pts.push([e.x + e.r * Math.cos(a), e.y + e.r * Math.sin(a)]);
        }
        fillPolygon(e.layer, pts);
      }
      head('CIRCLE', e.layer, e.dashed);
      g(10, e.x);
      g(20, e.y);
      g(40, e.r);
    } else {
      head('TEXT', e.layer);
      g(10, e.x);
      g(20, e.y);
      g(40, e.size);
      g(1, dxfText(e.text));
      if (e.angle) g(50, e.angle);
      const h = e.anchor === 'start' ? 0 : e.anchor === 'middle' ? 1 : 2;
      if (h) {
        g(72, h);
        g(11, e.x);
        g(21, e.y);
      }
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return out.join('\r\n') + '\r\n';
}
