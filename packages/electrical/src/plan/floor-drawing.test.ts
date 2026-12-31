import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveStair,
} from '@ed/core';
import {
  addOpening,
  addRoom,
  addRoutePath,
  addWalls,
  placeDevice,
  resolveDevice,
} from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import type { DrawingItem, DrawingText } from '../panel/drawing';
import {
  FLOOR_SHEETS,
  type FloorItemInfo,
  floorDrawing,
  floorDrawingDxf,
  floorDrawingFits,
  nearestMark,
} from './floor-drawing';

const ITEMS: Record<string, FloorItemInfo> = {
  // zásuvka bez výšky v katalogu: výchozí výška z nastavení projektu (socket 300)
  ZAS: { symbol: 'socket', category: 'socket', mounting: 'wall', defaultHeightMm: null },
  VYP: { symbol: 'switch1', category: 'switch', mounting: 'wall', defaultHeightMm: 1200 },
  SVT: { symbol: null, category: 'luminaire', mounting: 'ceiling', defaultHeightMm: null },
  KNX: { symbol: null, category: 'knxSensor', mounting: 'wall', defaultHeightMm: 1200 },
};
const itemOf = (code: string) => ITEMS[code] ?? null;
const tr = (k: string, params?: Record<string, unknown>) =>
  params ? `${k}${JSON.stringify(params)}` : k;
const META = { date: '12. 12. 2026' };

/** Byt 4 × 3 m (osy), stěny 150 mm, dveře, okno, místnost, tři prvky a trasa. */
function setup() {
  const ids = createSeededIdGenerator(5);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'Byt' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 3000 },
        { x: 0, y: 3000 },
      ],
      closed: true,
      thicknessMm: 150,
    }),
  );
  const wallAt = (y: number, x: number) =>
    Object.values(p.walls).find((w) => {
      const a = p.wallNodes[w.startNode]!;
      const b = p.wallNodes[w.endNode]!;
      return a.y === y && b.y === y && Math.min(a.x, b.x) <= x && Math.max(a.x, b.x) >= x;
    })!.id;
  const top = wallAt(0, 2000);
  const bottom = wallAt(3000, 2000);
  run(
    addOpening({
      wallId: bottom,
      kind: 'door',
      offsetMm: 1000,
      widthMm: 800,
      swing: { hinge: 'start', side: 'left' },
    }),
  );
  run(addOpening({ wallId: top, kind: 'window', offsetMm: 2000, widthMm: 1200 }));
  run(
    addRoom({
      floorId,
      boundary: { kind: 'auto', seed: { x: 2000, y: 1500 } },
      number: '101',
      name: 'Pokoj',
    }),
  );
  const dev = (catalogCode: string, placement: never, heightMm: number | null, id: Id) =>
    run(
      placeDevice({
        id,
        floorId,
        catalogCode,
        placement,
        mounting: catalogCode === 'SVT' ? 'ceiling' : 'wall',
        heightMm,
      }),
    );
  const socket = ids.next();
  const sw = ids.next();
  const light = ids.next();
  dev('ZAS', { kind: 'wall', wallId: top, offsetMm: 800, side: 'right' } as never, 300, socket);
  dev('VYP', { kind: 'wall', wallId: top, offsetMm: 3200, side: 'right' } as never, 1500, sw);
  dev('SVT', { kind: 'free', x: 2000, y: 1500, rotationDeg: 0 } as never, null, light);
  run(
    addRoutePath({
      floorId,
      points: [
        { x: 500, y: 300 },
        { x: 3500, y: 300 },
      ],
      laying: 'ceilingConduit',
      zMm: 2600,
    }),
  );
  const labels = new Map<Id, string>([
    [socket, 'RG/FA1.1'],
    [sw, 'RG/FA2.1'],
  ]);
  return { p, floorId, labels };
}

const texts = (items: readonly DrawingItem[]) =>
  items.filter((i): i is DrawingText => i.kind === 'text').map((i) => i.text);

describe('výkres podlaží (M8b)', () => {
  it('list A3 v měřítku 1:50: stěny vyplněné, otvory vyříznuté', () => {
    const { p, floorId, labels } = setup();
    const d = floorDrawing(p, floorId, { scale: 50, format: 'A3' }, itemOf, labels, tr, META);
    expect(d.sheet.width).toBe(FLOOR_SHEETS.A3.width);
    expect(d.sheet.height).toBe(FLOOR_SHEETS.A3.height);
    expect(d.fits).toBe(true);
    const walls = d.sheet.items.filter((i) => i.kind === 'line' && i.stroke === 'wall' && i.fill);
    // 4 stěny, dveře a okno rozdělí po jedné stěně na dvě části (+ výplně styků v rozích)
    expect(walls.length).toBeGreaterThanOrEqual(6);
    // vnější rozměr 4150 mm při 1:50 = 83 mm na papíře
    const xs = walls.flatMap((w) => (w.kind === 'line' ? w.pts.map((q) => q[0]) : []));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(83, 1);
    // dveře: křídlo a oblouk otevírání
    expect(d.sheet.items.some((i) => i.kind === 'line' && i.stroke === 'hidden')).toBe(true);
  });

  it('značky mají polohu na listu i při přiblížení a nejbližší jde najít klepnutím', () => {
    const { p, floorId, labels } = setup();
    for (const scale of [12.5, 100]) {
      const d = floorDrawing(p, floorId, { scale, format: 'A3' }, itemOf, labels, tr, META);
      expect(d.marks.map((m) => m.id).sort()).toEqual(Object.keys(p.devices).sort());
      for (const m of d.marks) expect(nearestMark(d, m.x + 0.5, m.y, 3)).toEqual(m);
      const [m] = d.marks;
      const at = resolveDevice(p, p.devices[m!.id]!)!.pose;
      const { ox, oy, cx, cy } = d.toModel;
      // značka stojí u líce stěny, nejdál o svoji velikost
      expect(
        Math.hypot(m!.x - ox - (at.x - cx) / scale, m!.y - oy - (at.y - cy) / scale),
      ).toBeLessThan(5);
      expect(nearestMark(d, -500, -500, 3)).toBeNull();
    }
  });
  it('schodiště: stupně, výstupní čára a počet výšek jen v podlaží, odkud vede', () => {
    const { p, floorId, labels } = setup();
    const before = floorDrawing(p, floorId, { scale: 50, format: 'A3' }, itemOf, labels, tr, META)
      .sheet.items.length;
    const ids = createSeededIdGenerator(9);
    const next = execute(
      p,
      saveStair({
        name: 'Schody',
        floorId,
        x: 500,
        y: 1000,
        flights: [4],
        widthMm: 900,
        treadMm: 250,
        riseMm: 720,
      }),
      { ids, actor: 'user' },
    ).state;
    const {
      sheet: { items },
    } = floorDrawing(next, floorId, { scale: 50, format: 'A3' }, itemOf, labels, tr, META);
    // tři stupně, čára, šipka a popisek
    expect(items).toHaveLength(before + 6);
    expect(items.some((i) => i.kind === 'text' && i.text === '4 × 180/250')).toBe(true);
  });
  it('místnost, štítky obvodů a výška jen u výjimky', () => {
    const { p, floorId, labels } = setup();
    const d = floorDrawing(p, floorId, { scale: 50, format: 'A3' }, itemOf, labels, tr, META);
    const t = texts(d.sheet.items);
    expect(t).toContain('101 Pokoj');
    expect(t.some((s) => s.startsWith('floorDrawing.area'))).toBe(true);
    expect(t).toContain('RG/FA1.1');
    expect(t).toContain('RG/FA2.1');
    // vypínač ve 1500 (výchozí 1200) → výška u prvku; zásuvka ve výchozí výšce → bez výšky
    expect(t).toContain('floorDrawing.height{"height":1500}');
    expect(t).not.toContain('floorDrawing.height{"height":300}');
  });

  it('legenda jen s použitými značkami a výchozími výškami, trasa a razítko', () => {
    const { p, floorId, labels } = setup();
    const d = floorDrawing(p, floorId, { scale: 50, format: 'A3' }, itemOf, labels, tr, META);
    const t = texts(d.sheet.items);
    expect(t).toContain('floorDrawing.legend');
    expect(t).toContain('floorDrawing.symbol.socket');
    expect(t).toContain('floorDrawing.symbol.switch1');
    expect(t).toContain('floorDrawing.symbol.lightOutlet3');
    expect(t).not.toContain('floorDrawing.symbol.socket2');
    expect(t).not.toContain('catalog.category.knxSensor');
    expect(t).toContain('floorDrawing.defaultHeight{"height":300}');
    expect(t).toContain('floorDrawing.route');
    expect(d.sheet.items.some((i) => i.kind === 'line' && i.stroke === 'route')).toBe(true);
    expect(t).toContain('Byt');
    expect(t).toContain('floorDrawing.title.electrical{"floor":"1.NP"}');
    expect(t).toContain('floorDrawing.scale{"scale":50}');
    expect(t).toContain('panelDrawing.legalNote');
    expect(t).toContain('panelDrawing.date{"date":"12. 12. 2026"}');
  });

  it('popisek na stěně pokračuje v ose značky, u vodorovné stěny svisle', () => {
    const { p, floorId, labels } = setup();
    const d = floorDrawing(p, floorId, { scale: 50, format: 'A3' }, itemOf, labels, tr, META);
    const wall = Object.values(p.devices).filter((x) => x.mounting === 'wall' && labels.has(x.id));
    expect(wall.length).toBeGreaterThan(0);
    for (const dev of wall) {
      const { rotationDeg } = resolveDevice(p, dev)!.pose;
      const label = d.sheet.items.find((i) => i.kind === 'text' && i.text === labels.get(dev.id));
      expect(label).toMatchObject({ angle: Math.round(rotationDeg / 90) % 2 ? -90 : 0 });
    }
  });

  it('měřítko 1:100 kreslí poloviční rozměry; značky mají na papíře stejnou velikost', () => {
    const { p, floorId, labels } = setup();
    const span = (scale: 50 | 100) => {
      const d = floorDrawing(p, floorId, { scale, format: 'A3' }, itemOf, labels, tr, META);
      const xs = d.sheet.items.flatMap((i) =>
        i.kind === 'line' && i.stroke === 'wall' ? i.pts.map((q) => q[0]) : [],
      );
      const sym = d.sheet.items.filter((i) => i.kind === 'line' && i.stroke === 'symbol');
      return { w: Math.max(...xs) - Math.min(...xs), symbols: sym.length };
    };
    const a = span(50);
    const b = span(100);
    expect(b.w).toBeCloseTo(a.w / 2, 1);
    expect(b.symbols).toBe(a.symbols);
  });

  it('velké podlaží se na A3 v 1:50 nevejde, na A2 v 1:100 ano', () => {
    const ids = createSeededIdGenerator(9);
    const user: CommandContext = { ids, actor: 'user' };
    let p: Project = createProject({ name: 'Hala' }, ids);
    p = execute(p, addFloor({ name: 'Hala' }), user).state;
    const floorId = p.floorOrder[0]!;
    p = execute(
      p,
      addWalls({
        floorId,
        points: [
          { x: 0, y: 0 },
          { x: 30000, y: 0 },
          { x: 30000, y: 20000 },
        ],
        thicknessMm: 300,
      }),
      user,
    ).state;
    expect(floorDrawingFits(p, floorId, { scale: 50, format: 'A3' })).toBe(false);
    expect(floorDrawingFits(p, floorId, { scale: 100, format: 'A2' })).toBe(true);
    const d = floorDrawing(p, floorId, { scale: 50, format: 'A3' }, itemOf, new Map(), tr, META);
    expect(d.fits).toBe(false);
  });

  it('slaboproud: stavba zůstane, silnoproudé prvky a štítky ne', () => {
    const { p, floorId, labels } = setup();
    const of = (trade?: 'lowVoltage', kind: FloorItemInfo['category'] = 'socket') =>
      floorDrawing(
        p,
        floorId,
        { scale: 50, format: 'A3', trade },
        (code) => (code === 'ZAS' ? { ...ITEMS.ZAS!, category: kind } : itemOf(code)),
        labels,
        tr,
        META,
      ).sheet.items;
    const walls = (items: readonly DrawingItem[]) => items.filter((i) => i.layer === 'walls');
    const none = of('lowVoltage');
    expect(walls(none)).toEqual(walls(of()));
    expect(none.some((i) => i.layer === 'devices')).toBe(false);
    expect(texts(none).join()).not.toContain('RG/FA');
    expect(texts(none).join()).toContain('title.lowVoltage');
    // společná trasa (all) patří i slaboproudu
    expect(none.some((i) => i.layer === 'routes')).toBe(true);
    const data = texts(of('lowVoltage', 'dataOutlet'));
    expect(data).toContain('RG/FA1.1');
    expect(data).not.toContain('RG/FA2.1');
  });

  it('prázdné podlaží: jen rámeček, razítko a měřítko', () => {
    const ids = createSeededIdGenerator(3);
    let p: Project = createProject({ name: 'Nový' }, ids);
    p = execute(p, addFloor({ name: '1.NP' }), { ids, actor: 'user' }).state;
    const d = floorDrawing(
      p,
      p.floorOrder[0]!,
      { scale: 50, format: 'A3' },
      itemOf,
      new Map(),
      tr,
      META,
    );
    expect(d.fits).toBe(true);
    expect(d.sheet.items.some((i) => i.kind === 'line' && i.stroke === 'wall')).toBe(false);
    expect(texts(d.sheet.items)).toContain('panelDrawing.legalNote');
  });

  it('neznámé podlaží je chyba', () => {
    const { p, labels } = setup();
    expect(() =>
      floorDrawing(p, 'nic' as Id, { scale: 50, format: 'A3' }, itemOf, labels, tr, META),
    ).toThrow();
  });

  it('DXF: model 1:1 v mm s osou y nahoru, vrstvy podle druhu, texty zvětšené měřítkem', () => {
    const { p, floorId, labels } = setup();
    const d = floorDrawing(p, floorId, { scale: 50, format: 'A3' }, itemOf, labels, tr, META);
    const dxf = floorDrawingDxf(d);
    expect(dxf.layers.map((l) => l.name)).toEqual([
      'E-STENY',
      'E-OTVORY',
      'E-MISTNOSTI',
      'E-PRVKY',
      'E-POPISKY',
      'E-TRASY',
      'E-RAZITKO',
    ]);
    const walls = dxf.entities.filter((e) => e.layer === 'E-STENY' && e.kind === 'line');
    const xs = walls.flatMap((e) => (e.kind === 'line' ? e.pts.map((q) => q[0]) : []));
    const ys = walls.flatMap((e) => (e.kind === 'line' ? e.pts.map((q) => q[1]) : []));
    // osy 0…4000 × 0…3000, stěny 150 mm: obrys −75…4075; y je převrácené
    expect(Math.min(...xs)).toBeCloseTo(-75, 0);
    expect(Math.max(...xs)).toBeCloseTo(4075, 0);
    expect(Math.max(...ys)).toBeCloseTo(75, 0);
    expect(Math.min(...ys)).toBeCloseTo(-3075, 0);
    const label = dxf.entities.find((e) => e.kind === 'text' && e.text === 'RG/FA1.1');
    expect(label).toMatchObject({ layer: 'E-POPISKY', size: 90 });
    expect(dxf.entities.some((e) => e.layer === 'E-TRASY' && e.kind === 'line' && e.dashed)).toBe(
      true,
    );
    expect(
      dxf.entities.some(
        (e) => e.kind === 'text' && e.layer === 'E-RAZITKO' && e.text === 'panelDrawing.legalNote',
      ),
    ).toBe(true);
    expect(dxf.entities.some((e) => e.layer === 'E-PRVKY')).toBe(true);
    expect(dxf.dash).toEqual([100, -50]);
  });
});
