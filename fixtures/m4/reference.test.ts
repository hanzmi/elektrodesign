import { collectFindings } from '../../packages/electrical/src/findings';
import { readFileSync, writeFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { build, fixture } from './house';
import { setMaterialPrice, type Project } from '../../packages/core/src/index';
import {
  addOpening,
  addRoom,
  updateDevice,
  wallsFromOutlines,
} from '../../packages/geometry/src/index';
import { calibrateFromLine } from '../../packages/import/src/pdf/calibrate';
import { DEFAULT_CATALOG_CZ } from '../../packages/catalog/src/index';
import { billOfMaterials, cableTable, ledStripPowerW } from '../../packages/electrical/src/index';
import { createRack, addRackDevice } from '../../packages/lowvoltage/src/index';
import { loadBuiltinProfile } from '../../packages/rules/src/index';
import { saveEdc, loadEdc } from '../../packages/io/src/edc';

it('kalibrace obrysů 10 × 6 m – všechny uzly do 1 mm a dveře mimo T-styky', () => {
  const house = JSON.parse(
    readFileSync(new URL('../import/house-outline.json', import.meta.url), 'utf8'),
  ) as {
    segments: [number, number, number, number][];
    expected: {
      walls: number;
      nodes: [number, number][];
      gaps: { fromX: number; toX: number; y: number }[];
    };
  };
  const scale = calibrateFromLine({ x: 0, y: 0 }, { x: 800, y: 0 }, 10000)!;
  const point = (x: number, y: number) => ({ x: (x / 12.5) * scale, y: (y / 12.5) * scale });
  const r = wallsFromOutlines(
    house.segments.map(([x, y, u, v]) => ({ a: point(x, y), b: point(u, v) })),
    { thicknessesMm: [125, 200, 250, 300] },
  );
  expect(r.walls).toHaveLength(house.expected.walls);
  expect(
    r.nodes.map((_, i) => r.walls.filter((w) => w.start === i || w.end === i).length).sort(),
  ).toEqual([2, 2, 2, 2, 3, 3]);
  expect(r.nodes).toHaveLength(house.expected.nodes.length);
  for (const [x, y] of house.expected.nodes)
    expect(Math.min(...r.nodes.map((n) => Math.hypot(n.x - x, n.y - y)))).toBeLessThan(1);
  expect(
    r.gaps.map((g) => {
      const w = r.walls[g.wall]!,
        a = r.nodes[w.start]!,
        b = r.nodes[w.end]!;
      const x = (d: number) => a.x + Math.sign(b.x - a.x) * d;
      return {
        fromX: Math.min(x(g.fromMm), x(g.toMm)),
        toX: Math.max(x(g.fromMm), x(g.toMm)),
        y: a.y,
      };
    }),
  ).toEqual(house.expected.gaps);
});

it('referenční dům – délky, nálezy, rozpočet a vazby přežijí přenos .edc', () => {
  const s = build(),
    floorId = s.floorOf(0);
  s.run(
    addRoom({
      floorId,
      name: 'Garáž',
      type: 'garage',
      boundary: { kind: 'auto', seed: { x: 4500, y: 2000 } },
    }),
  );
  const right = Object.values(s.p.walls).find(
    (w) =>
      w.floorId === floorId &&
      s.p.wallNodes[w.startNode]!.x === 6000 &&
      s.p.wallNodes[w.endNode]!.x === 6000,
  )!;
  s.run(addOpening({ wallId: right.id, offsetMm: 1000, widthMm: 900, kind: 'door' }));
  s.run(addOpening({ wallId: right.id, offsetMm: 2800, widthMm: 1200, kind: 'window' }));
  const rackId = s.ids.next();
  s.run(
    createRack({
      id: rackId,
      deviceId: s.place('DR', 0, 'GEN-DR', [4500, 3850], 1500),
      label: 'DR1',
      heightU: 12,
    }),
  );
  s.run(addRackDevice({ rackId, kind: 'switch', modelCode: 'USW-16-PoE' }));
  const led = s.place('LED', 0, 'GEN-LED24-1', [4500, 2000], 2600, true);
  s.run(updateDevice({ id: led, led: { lengthM: 2.5, wattsPerM: 8 } }));
  s.run(setMaterialPrice({ key: 'device:GEN-LED24-1', price: 120 }));
  const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
  const opts = { itemOf, profile: loadBuiltinProfile('CZ-2026-12') };
  function check(p: Project) {
    expect(p.floorOrder).toHaveLength(2);
    expect(Object.keys(p.devices)).toHaveLength(11);
    expect(Object.keys(p.busMembers)).toHaveLength(2);
    expect(Object.keys(p.openings)).toHaveLength(2);
    expect(Object.values(p.rackDevices)[0]).toMatchObject({ rackId, ports: 18, poeBudgetW: 42 });
    expect(ledStripPowerW(p, itemOf, led)).toBe(20);
    const table = cableTable(p, opts);
    expect(table.rows).toHaveLength(8);
    for (const [name, ref] of Object.entries(fixture.expected)) {
      const row = table.rows.find((r) => r.deviceId === s.k(name))!;
      expect(row.toDeviceId).toBe(s.k(ref.to));
      expect(row.lengthMm).toBe(ref.lengthMm);
      expect(row.findings).toContain('reservesMissing');
    }
    const bom = billOfMaterials(p, DEFAULT_CATALOG_CZ, undefined, table);
    const strip = bom.devices.find((d) => d.code === 'GEN-LED24-1')!;
    expect(strip.lengthM! * p.materialPricesCzk!['device:GEN-LED24-1']!).toBe(300);
    const findings = collectFindings(p, opts)
      .map((v) => v.code)
      .sort();
    expect(findings).toEqual([
      'buttonUnlinked',
      'buttonUnlinked',
      ...Array(4).fill('missingValue'),
      'noLineSource',
      ...Array(3).fill('noPhase'),
      ...Array(3).fill('noRating'),
      'noSpd',
      'socketNoRcd',
      'socketNoRcd',
    ]);
    return { table, bom, findings };
  }
  const before = check(s.p);
  const archived = loadEdc(readFileSync(new URL('./reference.edc', import.meta.url))).project;
  expect(check(archived)).toEqual(before);
  const bytes = saveEdc(s.p, { savedAt: '2026-01-01T00:00:00.000Z' });
  const restored = loadEdc(bytes).project;
  expect(restored).toEqual(s.p);
  expect(check(restored)).toEqual(before);
  if (process.env.ED_REFERENCE_PATH) writeFileSync(process.env.ED_REFERENCE_PATH, bytes);
});
