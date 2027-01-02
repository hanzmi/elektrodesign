import { type DxfEntity, type DxfLayer, dxfText } from './dxf';

/**
 * Zápis DXF 2000 (AC1015, ASCII): celý návrh v modelovém prostoru 1:1 v mm a každý list jako
 * rozvržení s výřezy v měřítku. R12 (`writeDxf`) rozvržení neumí, proto je zápis zvlášť.
 */
export type LayoutEntity =
  | (DxfEntity & {
      /** ACI barva místo barvy hladiny. */ color?: number;
      /** Setiny mm. */ weight?: number;
    })
  | { kind: 'insert'; layer: string; block: string; x: number; y: number; sx: number; sy: number };
export interface DxfViewport {
  /** Střed a rozměr výřezu na papíře, mm (y nahoru). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Bod modelu ve středu výřezu. */
  cx: number;
  cy: number;
  scale: number;
}
export interface DxfLayout {
  name: string;
  width: number;
  height: number;
  entities: readonly LayoutEntity[];
  viewports: readonly DxfViewport[];
}
export interface DxfLayoutDocument {
  layers: readonly DxfLayer[];
  /** Čárkování na papíře, mm; v modelu se násobí měřítkem výřezu. */
  dash: readonly number[];
  blocks: Readonly<Record<string, readonly LayoutEntity[]>>;
  model: readonly LayoutEntity[];
  layouts: readonly DxfLayout[];
}
/** Hladina výřezů se netiskne. */
const VIEWPORT_LAYER = 'VYREZY';
/** Tloušťky čar, které DXF zná. */
const WEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100];
const weightOf = (w: number) =>
  WEIGHTS.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));

const num = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return String(Object.is(r, -0) ? 0 : r);
};
/** Název rozvržení bez diakritiky: `\\U+` v názvech tabulek ne každý program rozluští. */
const safeName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[<>/\\":;?*|,=`]/g, '-')
    .slice(0, 200);

export function writeDxfLayouts(doc: DxfLayoutDocument): string {
  const out: string[] = [];
  const g = (code: number, value: string | number) =>
    out.push(String(code).padStart(3, ' '), typeof value === 'number' ? num(value) : value);
  let next = 1;
  const handle = () => (next++).toString(16).toUpperCase();
  const xyz = (base: number, x: number, y: number, z = 0) => {
    g(base, x);
    g(base + 10, y);
    g(base + 20, z);
  };

  const names = new Set<string>();
  const layouts = doc.layouts.map((l, i) => {
    let name = safeName(l.name) || `List ${i + 1}`;
    while (names.has(name.toUpperCase())) name += '_';
    names.add(name.toUpperCase());
    const block = i ? `*Paper_Space${i - 1}` : '*Paper_Space';
    return { l, name, block, record: handle(), layout: handle() };
  });
  const H = {
    ...{ vport: handle(), ltype: handle(), layer: handle(), style: handle(), view: handle() },
    ...{ ucs: handle(), appid: handle(), dimstyle: handle(), records: handle(), root: handle() },
    ...{ groups: handle(), layouts: handle(), plotStyles: handle(), normal: handle() },
    ...{ modelRecord: handle(), modelLayout: handle(), dim: handle() },
  };
  const blocks = Object.entries(doc.blocks).map(([name, entities]) => ({
    ...{ name, entities, record: handle() },
  }));
  const box = (list: readonly LayoutEntity[]) => {
    const e = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (x: number, y: number, r = 0) => {
      e[0] = Math.min(e[0]!, x - r);
      e[1] = Math.min(e[1]!, y - r);
      e[2] = Math.max(e[2]!, x + r);
      e[3] = Math.max(e[3]!, y + r);
    };
    for (const i of list)
      if (i.kind === 'line') i.pts.forEach((q) => add(q[0], q[1]));
      else add(i.x, i.y, i.kind === 'circle' ? i.r : 0);
    return list.length ? (e as [number, number, number, number]) : ([0, 0, 0, 0] as const);
  };
  const extent = box(doc.model);

  // ---- HEADER
  g(0, 'SECTION');
  g(2, 'HEADER');
  const head = (name: string, code: number, value: string | number) => {
    g(9, name);
    g(code, value);
  };
  head('$ACADVER', 1, 'AC1015');
  head('$DWGCODEPAGE', 3, 'ANSI_1250');
  g(9, '$EXTMIN');
  xyz(10, extent[0], extent[1]);
  g(9, '$EXTMAX');
  xyz(10, extent[2], extent[3]);
  head('$LTSCALE', 40, 1);
  // čárky mají na papíře stejnou délku v každém měřítku
  head('$PSLTSCALE', 70, 1);
  head('$MEASUREMENT', 70, 1);
  head('$INSUNITS', 70, 4);
  head('$LWDISPLAY', 290, 1);
  head('$TILEMODE', 70, 1);
  const seed = out.length;
  head('$HANDSEED', 5, '0');
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'CLASSES');
  g(0, 'ENDSEC');

  // ---- TABLES
  g(0, 'SECTION');
  g(2, 'TABLES');
  const table = (name: string, id: string, n: number, body: () => void, extra?: string) => {
    g(0, 'TABLE');
    g(2, name);
    g(5, id);
    g(330, '0');
    g(100, 'AcDbSymbolTable');
    g(70, n);
    if (extra) g(100, extra);
    body();
    g(0, 'ENDTAB');
  };
  const record = (type: string, parent: string, sub: string, name: string, id = handle()) => {
    g(0, type);
    g(type === 'DIMSTYLE' ? 105 : 5, id);
    g(330, parent);
    g(100, 'AcDbSymbolTableRecord');
    g(100, sub);
    g(2, name);
  };
  table('VPORT', H.vport, 1, () => {
    record('VPORT', H.vport, 'AcDbViewportTableRecord', '*Active');
    g(70, 0);
    const pair = (code: number, x: number, y: number) => {
      g(code, x);
      g(code + 10, y);
    };
    pair(10, 0, 0);
    pair(11, 1, 1);
    pair(12, (extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2);
    pair(13, 0, 0);
    pair(14, 10, 10);
    pair(15, 10, 10);
    xyz(16, 0, 0, 1);
    xyz(17, 0, 0, 0);
    g(40, Math.max(1000, (extent[3] - extent[1]) * 1.1, (extent[2] - extent[0]) / 1.6));
    g(41, 1.6);
    g(42, 50);
    for (const c of [43, 44, 50, 51, 71]) g(c, 0);
    g(72, 1000);
    g(73, 1);
    g(74, 3);
    for (const c of [75, 76, 77, 78]) g(c, 0);
  });
  table('LTYPE', H.ltype, 4, () => {
    const type = (name: string, text: string, pattern: readonly number[]) => {
      record('LTYPE', H.ltype, 'AcDbLinetypeTableRecord', name);
      g(70, 0);
      g(3, text);
      g(72, 65);
      g(73, pattern.length);
      g(
        40,
        pattern.reduce((a, b) => a + Math.abs(b), 0),
      );
      for (const d of pattern) {
        g(49, d);
        g(74, 0);
      }
    };
    type('ByBlock', '', []);
    type('ByLayer', '', []);
    type('Continuous', 'Solid line', []);
    type('DASHED', 'Dashed __ __ __', doc.dash);
  });
  const layers = [{ name: '0', color: 7 }, ...doc.layers, { name: VIEWPORT_LAYER, color: 8 }];
  table('LAYER', H.layer, layers.length, () => {
    for (const l of layers) {
      record('LAYER', H.layer, 'AcDbLayerTableRecord', l.name);
      g(70, 0);
      g(62, l.color);
      g(6, 'Continuous');
      if (l.name === VIEWPORT_LAYER) g(290, 0);
      g(370, -3);
      g(390, H.normal);
    }
  });
  table('STYLE', H.style, 1, () => {
    record('STYLE', H.style, 'AcDbTextStyleTableRecord', 'Standard');
    for (const [c, v] of [
      [70, 0],
      [40, 0],
      [41, 1],
      [50, 0],
      [71, 0],
      [42, 2.5],
    ] as const)
      g(c, v);
    // písmo s českými znaky, které má každý Windows a CAD ho umí nahradit
    g(3, 'arial.ttf');
    g(4, '');
  });
  table('VIEW', H.view, 0, () => {});
  table('UCS', H.ucs, 0, () => {});
  table('APPID', H.appid, 1, () => {
    record('APPID', H.appid, 'AcDbRegAppTableRecord', 'ACAD');
    g(70, 0);
  });
  table(
    'DIMSTYLE',
    H.dimstyle,
    1,
    () => {
      record('DIMSTYLE', H.dimstyle, 'AcDbDimStyleTableRecord', 'Standard', H.dim);
      g(70, 0);
    },
    'AcDbDimStyleTable',
  );
  const spaces = [
    { name: '*Model_Space', record: H.modelRecord, layout: H.modelLayout },
    ...layouts.map((x) => ({ name: x.block, record: x.record, layout: x.layout })),
    ...blocks.map((x) => ({ name: x.name, record: x.record, layout: '0' })),
  ];
  table('BLOCK_RECORD', H.records, spaces.length, () => {
    for (const s of spaces) {
      record('BLOCK_RECORD', H.records, 'AcDbBlockTableRecord', s.name, s.record);
      g(340, s.layout);
    }
  });
  g(0, 'ENDSEC');

  // ---- prvky
  const start = (type: string, layer: string, owner: string, paper: boolean, sub: string) => {
    g(0, type);
    g(5, handle());
    g(330, owner);
    g(100, 'AcDbEntity');
    if (paper) g(67, 1);
    g(8, layer);
    return () => g(100, sub);
  };
  const entity = (e: LayoutEntity, owner: string, paper: boolean) => {
    const open = (type: string, sub: string, solid = false) => {
      const end = start(type, e.layer, owner, paper, sub);
      if (e.kind !== 'insert') {
        if (!solid && e.kind !== 'text' && e.dashed) g(6, 'DASHED');
        if (e.color !== undefined) g(62, e.color);
        if (e.weight !== undefined && !solid) g(370, weightOf(e.weight));
      }
      end();
    };
    const hatch = (body: () => void) => {
      open('HATCH', 'AcDbHatch', true);
      xyz(10, 0, 0);
      xyz(210, 0, 0, 1);
      g(2, 'SOLID');
      g(70, 1);
      g(71, 0);
      g(91, 1);
      body();
      g(97, 0);
      g(75, 1);
      g(76, 1);
      g(98, 0);
    };
    if (e.kind === 'insert') {
      open('INSERT', 'AcDbBlockReference');
      g(2, e.block);
      xyz(10, e.x, e.y);
      g(41, e.sx);
      g(42, e.sy);
      g(43, 1);
    } else if (e.kind === 'line') {
      if (e.fill && e.pts.length >= 3)
        hatch(() => {
          g(92, 3);
          g(72, 0);
          g(73, 1);
          g(93, e.pts.length);
          for (const [x, y] of e.pts) {
            g(10, x);
            g(20, y);
          }
        });
      if (e.pts.length === 2 && !e.closed) {
        open('LINE', 'AcDbLine');
        xyz(10, ...e.pts[0]!);
        xyz(11, ...e.pts[1]!);
        return;
      }
      open('LWPOLYLINE', 'AcDbPolyline');
      g(90, e.pts.length);
      g(70, (e.closed ? 1 : 0) + 128);
      g(43, 0);
      for (const [x, y] of e.pts) {
        g(10, x);
        g(20, y);
      }
    } else if (e.kind === 'circle') {
      if (e.fill)
        hatch(() => {
          g(92, 1);
          g(93, 1);
          g(72, 2);
          g(10, e.x);
          g(20, e.y);
          g(40, e.r);
          g(50, 0);
          g(51, 360);
          g(73, 1);
        });
      open('CIRCLE', 'AcDbCircle');
      xyz(10, e.x, e.y);
      g(40, e.r);
    } else {
      open('TEXT', 'AcDbText');
      xyz(10, e.x, e.y);
      g(40, e.size);
      g(1, dxfText(e.text));
      if (e.angle) g(50, e.angle);
      g(7, 'Standard');
      const h = e.anchor === 'start' ? 0 : e.anchor === 'middle' ? 1 : 2;
      if (h) {
        g(72, h);
        xyz(11, e.x, e.y);
      }
      g(100, 'AcDbText');
    }
  };
  const viewport = (v: DxfViewport, id: number, owner: string) => {
    start('VIEWPORT', VIEWPORT_LAYER, owner, true, 'AcDbViewport')();
    xyz(10, v.x, v.y);
    g(40, v.w);
    g(41, v.h);
    g(68, id);
    g(69, id);
    const pair = (code: number, x: number, y: number) => {
      g(code, x);
      g(code + 10, y);
    };
    pair(12, v.cx, v.cy);
    pair(13, 0, 0);
    pair(14, 10, 10);
    pair(15, 10, 10);
    xyz(16, 0, 0, 1);
    xyz(17, 0, 0, 0);
    g(42, 50);
    g(43, 0);
    g(44, 0);
    g(45, v.h * v.scale);
    g(50, 0);
    g(51, 0);
    g(72, 1000);
    // výřez je zamčený, aby posun kolečkem nezměnil měřítko
    g(90, id === 1 ? 32864 : 32864 | 16384);
    g(1, '');
    g(281, 0);
    g(71, 1);
    g(74, 0);
    xyz(110, 0, 0);
    xyz(111, 1, 0);
    xyz(112, 0, 1);
    g(79, 0);
  };
  const paper = ({ l, record: owner }: (typeof layouts)[number]) => {
    // první výřez představuje samotný list
    const sheet = { x: l.width / 2, y: l.height / 2, w: l.width, h: l.height };
    viewport({ ...sheet, cx: sheet.x, cy: sheet.y, scale: 1 }, 1, owner);
    l.viewports.forEach((v, i) => viewport(v, i + 2, owner));
    for (const e of l.entities) entity(e, owner, true);
  };

  // ---- BLOCKS; aktivní list má prvky v ENTITIES, ostatní ve svém bloku
  g(0, 'SECTION');
  g(2, 'BLOCKS');
  const block = (name: string, owner: string, body: () => void) => {
    start('BLOCK', '0', owner, false, 'AcDbBlockBegin')();
    g(2, name);
    g(70, 0);
    xyz(10, 0, 0);
    g(3, name);
    g(1, '');
    body();
    start('ENDBLK', '0', owner, false, 'AcDbBlockEnd')();
  };
  block('*Model_Space', H.modelRecord, () => {});
  layouts.forEach((x, i) => block(x.block, x.record, () => i && paper(x)));
  for (const b of blocks)
    block(b.name, b.record, () => b.entities.forEach((e) => entity(e, b.record, false)));
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'ENTITIES');
  for (const e of doc.model) entity(e, H.modelRecord, false);
  if (layouts[0]) paper(layouts[0]);
  g(0, 'ENDSEC');

  // ---- OBJECTS
  g(0, 'SECTION');
  g(2, 'OBJECTS');
  const dictionary = (id: string, owner: string, rows: readonly (readonly [string, string])[]) => {
    g(0, 'DICTIONARY');
    g(5, id);
    g(330, owner);
    g(100, 'AcDbDictionary');
    g(281, 1);
    for (const [name, ref] of rows) {
      g(3, name);
      g(350, ref);
    }
  };
  dictionary(H.root, '0', [
    ['ACAD_GROUP', H.groups],
    ['ACAD_LAYOUT', H.layouts],
    ['ACAD_PLOTSTYLENAME', H.plotStyles],
  ]);
  dictionary(H.groups, H.root, []);
  dictionary(H.layouts, H.root, [
    ['Model', H.modelLayout],
    ...layouts.map((x) => [x.name, x.layout] as const),
  ]);
  g(0, 'ACDBDICTIONARYWDFLT');
  g(5, H.plotStyles);
  g(330, H.root);
  g(100, 'AcDbDictionary');
  g(281, 1);
  g(3, 'Normal');
  g(350, H.normal);
  g(100, 'AcDbDictionaryWithDefault');
  g(340, H.normal);
  g(0, 'ACDBPLACEHOLDER');
  g(5, H.normal);
  g(330, H.plotStyles);
  const layout = (
    x: { id: string; record: string; name: string },
    width: number,
    height: number,
    order: number,
  ) => {
    g(0, 'LAYOUT');
    g(5, x.id);
    g(330, H.layouts);
    g(100, 'AcDbPlotSettings');
    g(1, '');
    g(2, 'none_device');
    g(4, '');
    g(6, '');
    for (const c of [40, 41, 42, 43]) g(c, 0);
    g(44, width);
    g(45, height);
    for (const c of [46, 47, 48, 49, 140, 141]) g(c, 0);
    g(142, 1);
    g(143, 1);
    // model: 1024 = prostor modelu; list: 688 = skutečné tloušťky čar a měřítko 1:1
    g(70, order ? 688 : 1712);
    g(72, 1);
    g(73, 0);
    g(74, order ? 5 : 1);
    g(7, '');
    g(75, 16);
    g(147, 1);
    g(148, 0);
    g(149, 0);
    g(100, 'AcDbLayout');
    g(1, x.name);
    g(70, 1);
    g(71, order);
    g(10, 0);
    g(20, 0);
    g(11, width);
    g(21, height);
    xyz(12, 0, 0);
    xyz(14, 0, 0);
    xyz(15, width, height);
    g(146, 0);
    xyz(13, 0, 0);
    xyz(16, 1, 0);
    xyz(17, 0, 1);
    g(76, 0);
    g(330, x.record);
  };
  layout({ id: H.modelLayout, record: H.modelRecord, name: 'Model' }, 420, 297, 0);
  layouts.forEach(({ l, name, record: owner, layout: id }, i) =>
    layout({ id, record: owner, name }, l.width, l.height, i + 1),
  );
  g(0, 'ENDSEC');
  g(0, 'EOF');
  out[seed + 3] = handle();
  return out.join('\r\n') + '\r\n';
}
