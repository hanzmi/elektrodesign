import { planDeviceGroup } from './device-group';
import { snapDevice } from './device-snap';
import { socketRow, type SocketRowOptions } from './socket-row';
import { saveProtection, hitsZone } from '@ed/geometry';
import { roomPlan, perimeterPath } from './room-plan';
import { addRoom, addRoutePath, updateRoom, distance } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { DEFAULT_CATALOG_CZ, type CatalogItem } from '@ed/catalog';
import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import {
  addOpening,
  addWalls,
  createAssembly,
  placeDevice,
  saveCatalogItems,
  updateWall,
} from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { billOfMaterials, projectCatalogItems } from './bom';
import { defaultHeightMm, frameJoinRule, proposeDevicePlacement } from './placement';

const item = (code: string): CatalogItem => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code)!;

function setup() {
  const ids = createSeededIdGenerator(31);
  const user: CommandContext = { ids, actor: 'user' };
  let p = createProject({ name: 'T' }, ids);
  p = execute(p, addFloor({ name: '1.NP', clearHeightMm: 2750 }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1]) => (p = execute(p, cmd, user).state);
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
      thicknessMm: 200,
      type: 'exterior',
    }),
  );
  const top = Object.values(p.walls).find(
    (w) => p.wallNodes[w.startNode]!.y === 0 && p.wallNodes[w.endNode]!.y === 0,
  )!;
  run(
    addOpening({
      wallId: top.id,
      kind: 'window',
      offsetMm: 2500,
      widthMm: 1000,
      sillMm: 900,
      heightMm: 1500,
    }),
  );
  return {
    get p(): Project {
      return p;
    },
    floorId,
    run,
    top,
  };
}

const place = (s: ReturnType<typeof setup>, code: string, x: number, y: number) => {
  const prop = proposeDevicePlacement(s.p, s.floorId, item(code), { x, y }, 300);
  if (!prop.ok) throw new Error(prop.reason);
  s.run(
    placeDevice({
      floorId: s.floorId,
      catalogCode: code,
      placement: prop.placement,
      mounting: prop.mounting,
      heightMm: prop.heightMm,
    }),
  );
  return Object.keys(s.p.devices).at(-1) as Id;
};

describe('vložení prvku z katalogu (C3, C4, C6)', () => {
  it('zásuvka na líc s výškou 300, spínač 1 200, ostatní bez výšky (TODO)', () => {
    const s = setup();
    const r = proposeDevicePlacement(s.p, s.floorId, item('GEN-ZAS-1'), { x: 1000, y: 250 }, 300);
    expect(r).toMatchObject({
      ok: true,
      mounting: 'wall',
      heightMm: 300,
      placement: { kind: 'wall', wallId: s.top.id, side: 'right' },
    });
    expect(defaultHeightMm(s.p, item('GEN-SP-1'))).toBe(1200);
    expect(defaultHeightMm(s.p, item('GEN-KNX-TEP'))).toBeNull();
    expect(defaultHeightMm(s.p, item('GEN-SV-STROP'))).toBeNull();
  });

  it('nástěnný prvek daleko od stěny se odmítne, stropní padne volně', () => {
    const s = setup();
    expect(
      proposeDevicePlacement(s.p, s.floorId, item('GEN-ZAS-1'), { x: 2000, y: 1500 }, 300),
    ).toEqual({ ok: false, reason: 'noWall' });
    expect(
      proposeDevicePlacement(s.p, s.floorId, item('GEN-SV-STROP'), { x: 2000, y: 1500 }, 300),
    ).toMatchObject({ ok: true, mounting: 'ceiling', placement: { kind: 'free', x: 2000 } });
  });

  it('elektroměrový pilíř stojí volně i mimo stěny a u stěny se k ní nepřichytí', () => {
    const s = setup();
    for (const at of [
      { x: -8000, y: 12000 },
      { x: 1000, y: 250 },
    ])
      expect(proposeDevicePlacement(s.p, s.floorId, item('GEN-RE-PILIR'), at, 300)).toEqual({
        ok: true,
        placement: { kind: 'free', ...at, rotationDeg: 0 },
        mounting: 'floor',
        heightMm: null,
      });
    // nástěnný RE se chová jako dřív
    expect(
      proposeDevicePlacement(s.p, s.floorId, item('GEN-RE'), { x: -8000, y: 12000 }, 300),
    ).toEqual({ ok: false, reason: 'noWall' });
  });

  it('žaluzie a kontakt u okna se navážou na okno; motor nad oknem', () => {
    const s = setup();
    const blind = proposeDevicePlacement(
      s.p,
      s.floorId,
      item('GEN-ZAL-MOTOR'),
      { x: 2600, y: 200 },
      300,
    );
    expect(blind).toMatchObject({ ok: true, heightMm: 2400, placement: { kind: 'opening' } });
    const contact = proposeDevicePlacement(
      s.p,
      s.floorId,
      item('GEN-OKNO-KONTAKT'),
      { x: 2900, y: 200 },
      300,
    );
    expect(contact).toMatchObject({ ok: true, heightMm: null, placement: { kind: 'opening' } });
    // mimo okno: obyčejně na stěnu
    const away = proposeDevicePlacement(
      s.p,
      s.floorId,
      item('GEN-OKNO-KONTAKT'),
      { x: 800, y: 200 },
      300,
    );
    expect(away).toMatchObject({ ok: true, placement: { kind: 'wall' } });
  });
});

describe('C8: soupis prvků', () => {
  it('počty položek, rámečky a krabice (SDK stěna má krabici do SDK)', () => {
    const s = setup();
    const a = place(s, 'GEN-ZAS-1', 1000, 200);
    const b = place(s, 'GEN-ZAS-1', 1100, 200);
    place(s, 'GEN-SP-1', 500, 200);
    place(s, 'GEN-SV-STROP', 2000, 1500);
    s.run(createAssembly({ deviceIds: [a, b], orientation: 'horizontal', pitchMm: 71 }));
    // levá stěna je SDK
    const left = Object.values(s.p.walls).find(
      (w) => s.p.wallNodes[w.startNode]!.x === 0 && s.p.wallNodes[w.endNode]!.x === 0,
    )!;
    s.run(updateWall({ id: left.id, type: 'drywall' }));
    place(s, 'GEN-ZAS-2', 200, 1500);
    // vlastní položka z CSV a neznámý kód
    s.run(
      saveCatalogItems({
        items: [{ ...item('GEN-ZAS-1'), code: 'X-1', name: 'Vlastní zásuvka', orderCode: 'ABC' }],
      }),
    );
    place(s, 'GEN-ZAS-1', 3000, 2900);
    s.run(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'X-1',
        placement: { kind: 'wall', wallId: s.top.id, offsetMm: 3500, side: 'right' },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    s.run(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'NEZNAMY',
        placement: { kind: 'free', x: 100, y: 100, rotationDeg: 0 },
        mounting: 'floor',
        heightMm: null,
      }),
    );

    const bom = billOfMaterials(s.p, DEFAULT_CATALOG_CZ);
    expect(bom.devices.map((r) => [r.code, r.count, r.item?.orderCode ?? null])).toEqual([
      ['X-1', 1, 'ABC'],
      ['GEN-ZAS-2', 1, null],
      ['GEN-ZAS-1', 3, null],
      ['GEN-SP-1', 1, null],
      ['GEN-SV-STROP', 1, null],
      ['NEZNAMY', 1, null],
    ]);
    expect(bom.devices.at(-1)!.item).toBeNull();
    expect(bom.frames).toEqual([
      {
        slots: 2,
        orientation: 'horizontal',
        manufacturer: null,
        series: null,
        count: 1,
      },
    ]);
    expect(bom.boxes).toEqual([
      { boxType: 'KU 68-190', count: 5 },
      { boxType: 'KUL 68-45/LD', count: 1 },
    ]);
    expect(billOfMaterials(s.p, DEFAULT_CATALOG_CZ, ['01KBM8Z0090000000000000000' as Id])).toEqual({
      devices: [],
      frames: [],
      boxes: [],
      panelDevices: [],
      sleeveMm: 0,
      cables: [],
    });
  });
});

describe('slučování do rámečku: co se smí spojit', () => {
  const cat = DEFAULT_CATALOG_CZ;
  const own = (code: string, series: string) => ({
    ...item(code),
    code: `V-${code}`,
    manufacturer: 'V',
    series,
  });

  it('obecná zásuvka a spínač: výchozí rozteč 71 mm a 5 míst; vlastní řada z katalogu', () => {
    expect(frameJoinRule(cat, item('GEN-SP-1'), [item('GEN-ZAS-1'), item('GEN-OVL')])).toEqual({
      ok: true,
      pitchMm: 71,
      maxSlots: 5,
    });
    const series = [{ manufacturer: 'V', name: 'R', framePitchMm: 80, maxFrameSlots: 4 }];
    expect(frameJoinRule({ series }, own('GEN-SP-1', 'R'), [own('GEN-ZAS-1', 'R')])).toEqual({
      ok: true,
      pitchMm: 80,
      maxSlots: 4,
    });
  });

  it('jiná řada nebo výrobce, svítidlo, přívod či strop se odmítne', () => {
    expect(frameJoinRule(cat, own('GEN-SP-1', 'R'), [item('GEN-ZAS-1')])).toEqual({
      ok: false,
      reason: 'series',
    });
    expect(frameJoinRule(cat, own('GEN-SP-1', 'R'), [own('GEN-ZAS-1', 'Q')])).toMatchObject({
      reason: 'series',
    });
    for (const code of ['GEN-SV-STENA', 'GEN-PP-SPOR', 'GEN-ZAS400-16', 'GEN-KNX-PIR', 'GEN-RZV']) {
      expect(frameJoinRule(cat, item(code), [item('GEN-ZAS-1')]), code).toMatchObject({
        reason: 'category',
      });
    }
    expect(frameJoinRule(cat, item('GEN-ZAS-1'), [])).toMatchObject({ ok: false });
  });
});

describe('projekt se starými kódy katalogu (podle výrobců)', () => {
  it('starý kód se zobrazí jako obecná položka, v katalogu se ale nenabízí', () => {
    const s = setup();
    const map = projectCatalogItems(s.p, DEFAULT_CATALOG_CZ);
    expect(map.get('SU-ZAS-1')).toMatchObject({ code: 'SU-ZAS-1', symbol: 'socket' });
    expect(map.get('LG-VYP-6')).toMatchObject({ symbol: 'switch6', category: 'switch' });
    expect(DEFAULT_CATALOG_CZ.items.some((i) => i.code === 'SU-ZAS-1')).toBe(false);
  });
});

it('přichytí novou zásuvku pouze v dosahu svislého pásu', () => {
  const { p, floorId } = setup();
  const project = {
    ...p,
    rulesOverrides: {
      'ZONE.WALL': {
        topFromCeilingMm: 150,
        topWidthMm: 300,
        bottomFromFloorMm: 150,
        bottomWidthMm: 300,
        verticalFromEdgeMm: 100,
        verticalWidthMm: 200,
      },
    },
  };
  const propose = (x: number) =>
    proposeDevicePlacement(project, floorId, item('GEN-ZAS-1'), { x, y: 100 }, 300, {
      profile: loadBuiltinProfile('CZ-2026-12'),
      snapMm: 30,
    });
  expect(propose(320)).toMatchObject({ placement: { offsetMm: 300 } });
  expect(propose(335)).toMatchObject({ placement: { offsetMm: 335 } });
});

describe('návrh místnosti', () => {
  const options = { profile: loadBuiltinProfile('CZ-2026-12'), itemOf: item };
  function room() {
    const s = setup();
    s.run(
      addRoom({
        floorId: s.floorId,
        type: 'bedroom',
        boundary: { kind: 'auto', seed: { x: 1200, y: 1200 } },
      }),
    );
    const id = Object.values(s.p.rooms)[0]!.id;
    return { s, id, plan: () => roomPlan(s.p, id, options)! };
  }
  it('vynechá nejdelší volný úsek i přes počátek obvodu', () => {
    const path = perimeterPath(
      [
        { x: 0, y: 0 },
        { x: 500, y: 0 },
        { x: 500, y: 500 },
        { x: 0, y: 500 },
      ],
      [
        { x: 100, y: 0 },
        { x: 0, y: 120 },
      ],
    );
    expect(path.points).toHaveLength(3);
    expect(path.lengthMm).toBeCloseTo(220);
  });
  it('doplní prvky mimo otvor, opakování nevytvoří duplicity', () => {
    const { s, plan } = room();
    const initial = plan();
    expect(initial.devices.filter((d) => d.code === 'GEN-ZAS-1')).toHaveLength(3);
    for (const d of initial.devices) {
      const pl = d.payload.placement;
      if (pl.kind === 'wall' && pl.wallId === s.top.id)
        expect(Math.abs(pl.offsetMm - 2500)).toBeGreaterThan(500);
      s.run(placeDevice(d.payload));
    }
    expect(plan().devices).toHaveLength(0);
    const path = perimeterPath(initial.polygon, plan().existing);
    expect(distance(path.points[0]!, path.points.at(-1)!)).toBeGreaterThan(1);
    s.run(
      addRoutePath({
        floorId: s.floorId,
        points: path.points,
        zMm: 2750,
        laying: 'ceilingConduit',
      }),
    );
    expect(plan().hasRoute).toBe(true);
  });
  it('zohlední typ místnosti a existující zásuvku', () => {
    const { s, id, plan } = room();
    place(s, 'GEN-ZAS-1', 800, 150);
    expect(plan().devices.filter((d) => d.code === 'GEN-ZAS-1')).toHaveLength(2);
    s.run(updateRoom({ id, type: 'hall' }));
    expect(plan().devices.some((d) => d.code === 'GEN-ZAS-1')).toBe(false);
    s.run(updateRoom({ id, type: 'bathroom' }));
    expect(plan()).toBeNull();
  });
  it('neumístí prvky do zóny ani na její hranici', () => {
    const { s, plan } = room();
    const z = { floorId: s.floorId, name: 'Okraj', x: 0, y: 0, widthMm: 4000, heightMm: 1500 };
    s.run(saveProtection(z));
    expect(hitsZone(z, { x: -5, y: 1500 }, { x: 4400, y: 1500 })).toBe(true);
    expect(hitsZone(z, { x: -5, y: 1501 }, { x: 4400, y: 1501 })).toBe(false);
    expect(plan().devices.length).toBeGreaterThan(0);
    expect(plan().devices.every((d) => d.point.y > 1500)).toBe(true);
  });
});

it('obejde zónu po delší straně a při úplném zablokování trasu nenabídne', () => {
  const s = setup();
  s.run(
    saveProtection({
      floorId: s.floorId,
      name: 'Překážka',
      x: 200,
      y: -50,
      widthMm: 100,
      heightMm: 100,
    }),
  );
  const polygon = [
    { x: 0, y: 0 },
    { x: 500, y: 0 },
    { x: 500, y: 500 },
    { x: 0, y: 500 },
  ];
  const terminals = [
    { x: 100, y: 0 },
    { x: 400, y: 0 },
  ];
  const path = () => perimeterPath(polygon, terminals, Object.values(s.p.protectionZones));
  expect(path().lengthMm).toBeCloseTo(1700);
  s.run(
    saveProtection({
      floorId: s.floorId,
      name: 'Překážka 2',
      x: 200,
      y: 450,
      widthMm: 100,
      heightMm: 100,
    }),
  );
  expect(path()).toMatchObject({ blocked: true, points: [] });
});

it('rozliší obrys, dotyk a průnik v omezené výšce', () => {
  const s = setup();
  const circle = {
    floorId: s.floorId,
    name: 'Kruh',
    shape: 'circle' as const,
    x: 0,
    y: 0,
    widthMm: 1000,
    heightMm: 1000,
    fromMm: 200,
    toMm: 800,
  };
  expect(hitsZone(circle, { x: 0, y: 0 })).toBe(false);
  expect(hitsZone(circle, { x: 500, y: 0 }, { x: 500, y: 0 }, 800)).toBe(true);
  expect(hitsZone(circle, { x: 500, y: 500 }, { x: 500, y: 500 }, 900)).toBe(false);
  expect(hitsZone(circle, { x: 500, y: 500 }, { x: 500, y: 500 }, 0, 1000)).toBe(true);
  const triangle = {
    ...circle,
    shape: 'polygon' as const,
    vertices: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ],
  };
  expect(hitsZone(triangle, { x: 900, y: 900 })).toBe(false);
  expect(hitsZone(triangle, { x: -100, y: 300 }, { x: 1300, y: 300 }, 400)).toBe(true);
});

describe('slaboproud: rozmístění (v2 S1)', () => {
  it('výšky: datová a TV zásuvka jako zásuvka, klávesnice jako spínač, vlastní hodnota má přednost', () => {
    const s = setup();
    expect(defaultHeightMm(s.p, item('GEN-DZ-1'))).toBe(300);
    expect(defaultHeightMm(s.p, item('GEN-TV'))).toBe(300);
    expect(defaultHeightMm(s.p, item('GEN-EZS-KL'))).toBe(1200);
    expect(defaultHeightMm(s.p, item('GEN-EZS-PIR'))).toBeNull();
    expect(defaultHeightMm(s.p, item('GEN-AP'))).toBeNull();
    const p = {
      placementDefaults: {
        ...s.p.placementDefaults,
        heightsMm: { ...s.p.placementDefaults.heightsMm, dataOutlet: 450 },
      },
    };
    expect(defaultHeightMm(p, item('GEN-DZ-1'))).toBe(450);
  });

  it('datová a TV zásuvka jdou do rámečku se zásuvkou, kamera ani EZS ne', () => {
    const cat = DEFAULT_CATALOG_CZ;
    expect(frameJoinRule(cat, item('GEN-DZ-2'), [item('GEN-ZAS-2')])).toMatchObject({ ok: true });
    expect(frameJoinRule(cat, item('GEN-TV'), [item('GEN-ZAS-1'), item('GEN-DZ-1')])).toMatchObject(
      {
        ok: true,
      },
    );
    for (const code of ['GEN-KAM', 'GEN-EZS-PIR', 'GEN-EZS-KL'])
      expect(frameJoinRule(cat, item(code), [item('GEN-ZAS-1')]), code).toMatchObject({
        reason: 'category',
      });
  });

  it('magnetický kontakt EZS se naváže na okno i dveře, výška je horní hrana otvoru', () => {
    const s = setup();
    const right = Object.values(s.p.walls).find(
      (w) => s.p.wallNodes[w.startNode]!.x === 4000 && s.p.wallNodes[w.endNode]!.x === 4000,
    )!;
    s.run(
      addOpening({
        wallId: right.id,
        kind: 'door',
        offsetMm: 1500,
        widthMm: 900,
        sillMm: 0,
        heightMm: 1970,
      }),
    );
    const win = proposeDevicePlacement(
      s.p,
      s.floorId,
      item('GEN-EZS-MK'),
      { x: 2600, y: 200 },
      300,
    );
    expect(win).toMatchObject({ ok: true, heightMm: 2400, placement: { kind: 'opening' } });
    const door = proposeDevicePlacement(
      s.p,
      s.floorId,
      item('GEN-EZS-MK'),
      { x: 3800, y: 1500 },
      300,
    );
    expect(door).toMatchObject({ ok: true, heightMm: 1970, placement: { kind: 'opening' } });
    // okenní kontakt KNX dál jen k oknu
    const knx = proposeDevicePlacement(
      s.p,
      s.floorId,
      item('GEN-OKNO-KONTAKT'),
      { x: 3800, y: 1500 },
      300,
    );
    expect(knx).toMatchObject({ ok: true, placement: { kind: 'wall' } });
  });
});

it('řada zásuvek respektuje líc, výšku zóny, otvor a kraj stěny', () => {
  const s = setup();
  const id = place(s, 'GEN-ZAS-1', 1000, 200);
  const opts = { spacing: 500, count: 1, height: 450, direction: 1 as const };
  const row = (changes: Partial<SocketRowOptions> = {}) =>
    socketRow(s.p, s.p.devices[id]!, { ...opts, ...changes });
  expect(row().slots[0]).toMatchObject({
    point: { x: 1500, y: 100 },
    issue: null,
    payload: { heightMm: 450, catalogCode: 'GEN-ZAS-1' },
  });
  expect(row({ direction: -1 }).slots[0]?.point.x).toBe(500);
  expect(row({ count: 2 }).slots[1]?.issue).toBe('opening');
  expect(row({ direction: -1, count: 2 }).slots[1]?.issue).toBe('corner');
  expect(row({ direction: -1, count: 3 }).error).toBe('length');
  expect(row({ count: 1.5 }).error).toBe('count');
  expect(row({ spacing: 199 }).error).toBe('spacing');
  expect(row({ height: 3000 }).error).toBe('height');
  s.run(
    saveProtection({
      floorId: s.floorId,
      name: 'Z',
      shape: 'rect',
      targets: ['socket'],
      x: 1400,
      y: 0,
      widthMm: 200,
      heightMm: 200,
      fromMm: 400,
      toMm: 600,
    }),
  );
  expect(row().slots[0]?.issue).toBe('zone');
  expect(row({ height: 350 }).slots[0]?.issue).toBeNull();
  place(s, 'GEN-ZAS-1', 1500, 200);
  expect(row({ height: 350 }).slots[0]?.issue).toBe('occupied');
});

it('rozloží nové zásuvky mezi odstupy od konců osy a zachová kolize', () => {
  const s = setup();
  const id = place(s, 'GEN-ZAS-1', 1000, 200);
  const row = (count: number, start = 400, end = 600) =>
    socketRow(s.p, s.p.devices[id]!, {
      count,
      margins: { start, end },
      height: 450,
      spacing: 0,
      direction: -1,
    });
  expect(row(4).slots.map((x) => x.point.x)).toEqual([400, 1400, 2400, 3400]);
  expect(row(4).slots[2]?.issue).toBe('opening');
  expect(row(1).slots[0]?.point.x).toBe(1900);
  expect(row(2, 1000).slots[0]?.issue).toBe('occupied');
  expect(row(17).error).toBe('dense');
  expect(row(2, 3500).error).toBe('margins');
  expect(row(2, NaN).error).toBe('margins');
});

it('obejde otvor a původní zásuvku, zachová pořadí a odmítne neúplný návrh', () => {
  const s = setup();
  const id = place(s, 'GEN-ZAS-1', 1000, 200);
  const row = (count: number) =>
    socketRow(s.p, s.p.devices[id]!, {
      count,
      margins: { start: 1000, end: 500 },
      height: 450,
      spacing: 0,
      direction: 1,
      avoid: true,
    });
  const result = row(3);
  expect(result.offsets).toEqual([1200, 1900, 3500]);
  expect(result.slots.every((slot) => !slot.issue)).toBe(true);
  expect(row(12).error).toBe('blocked');
  s.run(
    saveProtection({
      floorId: s.floorId,
      name: 'Z',
      shape: 'rect',
      targets: ['socket'],
      x: 1100,
      y: 0,
      widthMm: 300,
      heightMm: 200,
      fromMm: 400,
      toMm: 600,
    }),
  );
  expect(row(3).offsets?.[0]).toBeGreaterThan(1400);
});

it('ruční posuny dodrží opačný směr, rozteč i omezení stěny', () => {
  const s = setup();
  const id = place(s, 'GEN-ZAS-1', 1000, 200);
  const row = (manual: number[]) =>
    socketRow(s.p, s.p.devices[id]!, {
      manual,
      count: 2,
      height: 450,
      spacing: 300,
      direction: -1,
    });
  expect(row([750, 550]).slots.map((slot) => slot.point.x)).toEqual([750, 550]);
  expect(row([750, 551]).error).toBe('manual');
  expect(row([550, 750]).error).toBe('manual');
  expect(row([1250, 550]).error).toBe('manual');
  expect(row([950, 550]).slots[0]?.issue).toBe('occupied');
  expect(row([750]).error).toBe('manual');
});

it('magnet porovná osy, protilehlé konce a společný roh, ignoruje vlastní prvek', () => {
  const s = setup();
  const id = place(s, 'GEN-ZAS-1', 650, 200);
  const moved = place(s, 'GEN-ZAS-1', 1450, 200);
  const anchor = {
    kind: 'wall' as const,
    wallId: s.top.id,
    side: 'right' as const,
    offsetMm: 3320,
  };
  expect(snapDevice(s.p, s.floorId, moved, anchor, 40)).toMatchObject({
    kind: 'corner',
    placement: { offsetMm: 3350 },
  });
  expect(snapDevice(s.p, s.floorId, moved, anchor, 20)).toBeNull();
  expect(snapDevice(s.p, s.floorId, id, anchor, 40)).toBeNull();
  const left = Object.values(s.p.walls).find(
    (w) => s.p.wallNodes[w.startNode]!.x === 0 && s.p.wallNodes[w.endNode]!.x === 0,
  )!;
  expect(
    snapDevice(s.p, s.floorId, moved, { ...anchor, wallId: left.id, offsetMm: 2330 }, 40),
  ).toMatchObject({ kind: 'corner', placement: { offsetMm: 2350 } });
  expect(
    snapDevice(s.p, s.floorId, moved, { kind: 'free', x: 670, y: 1300, rotationDeg: 0 }, 40)?.point,
  ).toEqual({ x: 650, y: 1300 });
});

it('hromadné zarovnání zachová první světlo a odmítne kolizi', () => {
  const s = setup();
  const ids = [
    place(s, 'GEN-SV-STROP', 500, 600),
    place(s, 'GEN-SV-STROP', 1300, 900),
    place(s, 'GEN-SV-STROP', 2500, 1700),
  ];
  const actions = planDeviceGroup(s.p, ids, 'alignY', 0, () => 'luminaire');
  if (typeof actions === 'string') throw Error(actions);
  expect(actions).toHaveLength(2);
  actions.forEach((cmd) => s.run(cmd));
  for (const id of ids) expect(s.p.devices[id]?.placement).toMatchObject({ y: 600 });
  expect(planDeviceGroup(s.p, ids, 'alignX', 0, () => 'luminaire')).toBe('occupied');
});

it('hromadné úpravy respektují otvor, výšku i zónu', () => {
  const s = setup();
  const ids = [500, 1200, 3500].map((x) => place(s, 'GEN-ZAS-1', x, 200));
  const plan = (h: number) => planDeviceGroup(s.p, ids, 'height', h, () => 'socket');
  expect(planDeviceGroup(s.p, ids, 'spreadWall', 0, () => 'socket')).toBe('opening');
  expect(plan(3000)).toBe('invalidHeight');
  s.run(
    saveProtection({
      floorId: s.floorId,
      name: 'Z',
      shape: 'rect',
      targets: ['socket'],
      x: 1100,
      y: 0,
      widthMm: 300,
      heightMm: 200,
      fromMm: 400,
      toMm: 600,
    }),
  );
  expect(plan(450)).toBe('zone');
  expect(plan(700)).toHaveLength(3);
});

it('rozteč na stěně pokračuje na stejné straně a ignoruje přesouvaný prvek', () => {
  const s = setup();
  const first = place(s, 'GEN-ZAS-1', 600, 200);
  place(s, 'GEN-ZAS-1', 1150, 200);
  const moved = place(s, 'GEN-ZAS-1', 1900, 200);
  const anchor = s.p.devices[first]!.placement;
  if (anchor.kind !== 'wall') throw Error('wall');
  expect(snapDevice(s.p, s.floorId, moved, { ...anchor, offsetMm: 1680 }, 40)).toMatchObject({
    kind: 'spacing',
    placement: { offsetMm: 1700 },
  });
});
it('rozteč nesmí přichytit zásuvku do okna', () => {
  const s = setup();
  const first = place(s, 'GEN-ZAS-1', 600, 200);
  place(s, 'GEN-ZAS-1', 1400, 200);
  const moved = place(s, 'GEN-ZAS-1', 1900, 200);
  const anchor = s.p.devices[first]!.placement;
  if (anchor.kind !== 'wall') throw Error('wall');
  expect(snapDevice(s.p, s.floorId, moved, { ...anchor, offsetMm: 2180 }, 40)).toBeNull();
});
