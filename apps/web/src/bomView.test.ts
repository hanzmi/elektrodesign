import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  setGroupWaste,
  setMaterialPrice,
  setRoomFinish,
  updateCostItem,
  type Id,
  type Masonry,
  type Project,
} from '@ed/core';
import {
  addPanelDevice,
  billOfMaterials,
  cableTable,
  entityBom,
  filterBom,
  lineCost,
  linePrice,
  projectBom,
} from '@ed/electrical';
import {
  addOpening,
  addRoom,
  finishQuantities,
  masonryCorners,
  masonryPlan,
  masonryView,
  updateDevice,
  updateWall,
} from '@ed/geometry';
import { loadEdc, saveEdc } from '@ed/io';
import { addRackDevice, createRack, linkPort } from '@ed/lowvoltage';
import { loadBuiltinProfile } from '@ed/rules';
import { expect, it } from 'vitest';
import { build } from '../../../fixtures/m4/house';
import { bomWorkbook } from './bom-export';
import { bomRow, budgetSheet, roomComparison, roomSheet } from './bomView';
import { finishScopeText, finishSheets, packsOf } from './finishText';
import i18n from './i18n';
import { runFeature } from './mcpHandlers';

const t = i18n.t;
const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
const opts = { itemOf, profile: loadBuiltinProfile('CZ-2026-12') };
const masonry: Masonry = {
  name: 'Test 150',
  length: 500,
  height: 250,
  depth: 150,
  bed: 0,
  joint: 0,
  shift: 250,
  minBond: 0,
  left: 0,
  right: 0,
  base: 0,
  top: 0,
  reverse: false,
  lintelHeight: 250,
  bearing: 250,
  ringRow: 10,
};

/** Referenční dům M4 doplněný o rack s propojkou, LED, model jističe a obvodové zdivo přízemí. */
function house() {
  const s = build();
  const floorId = s.floorOf(0);
  s.run(
    addRoom({
      floorId,
      name: 'Garáž',
      type: 'garage',
      boundary: { kind: 'auto', seed: { x: 4500, y: 2000 } },
    }),
  );
  const walls = Object.values(s.p.walls).filter((w) => w.floorId === floorId);
  for (const w of walls) s.run(updateWall({ id: w.id, type: 'exterior', masonry }));
  const wall = walls.find((w) => s.p.wallNodes[w.startNode]!.x === s.p.wallNodes[w.endNode]!.x)!;
  s.run(addOpening({ wallId: wall.id, offsetMm: 1000, widthMm: 900, kind: 'door' }));
  const rackId = s.ids.next();
  const cabinet = s.place('DR', 0, 'GEN-DR', [4500, 3850], 1500);
  s.run(createRack({ id: rackId, deviceId: cabinet, label: 'DR1', heightU: 12 }));
  const panelId = s.ids.next(),
    switchId = s.ids.next();
  s.run(addRackDevice({ id: panelId, rackId, kind: 'patchPanel', ports: 24 }));
  s.run(addRackDevice({ id: switchId, rackId, kind: 'switch', modelCode: 'USW-16-PoE' }));
  const outlet = s.place('DZ', 0, 'GEN-DZ-2', [1500, 100], 300);
  for (const port of [0, 1])
    s.run(
      linkPort({
        deviceId: outlet,
        kind: 'data',
        port,
        rackDeviceId: panelId,
        rackPort: port,
        switchDeviceId: switchId,
        switchPort: port,
      }),
    );
  const led = s.place('LED', 0, 'GEN-LED24-1', [4500, 2000], 2600, true);
  s.run(updateDevice({ id: led, led: { lengthM: 2.5, wattsPerM: 8 } }));
  const psu = s.ids.next();
  s.run(
    addPanelDevice({
      id: psu,
      panelId: Object.values(s.p.panels)[0]!.id,
      kind: 'knxPsu',
      label: 'G1',
    }),
  );
  return { s, wall, cabinet, outlet, led, rackId };
}
const bomOf = (p: Project) => projectBom(p, DEFAULT_CATALOG_CZ, cableTable(p, opts));

it('výkaz obsahuje všechny profese a nic nepočítá dvakrát', () => {
  const { s } = house();
  const { p } = s;
  const { lines, issues } = bomOf(p);
  const table = cableTable(p, opts);
  const old = billOfMaterials(p, DEFAULT_CATALOG_CZ, undefined, table);
  expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
  const qty = (group: string) =>
    lines.filter((l) => l.spec.group === group).reduce((sum, l) => sum + l.qty, 0);
  // Každý prvek, přístroj a kabel právě jednou.
  for (const row of old.devices)
    expect(lines.find((l) => l.key === 'device:' + row.code)!.qty).toBe(row.lengthM ?? row.count);
  const sources = lines.filter((l) => l.spec.group === 'device').flatMap((l) => l.sources);
  expect(sources.map((v) => v.id).sort()).toEqual(Object.keys(p.devices).sort());
  expect(qty('panel')).toBe(Object.keys(p.panelDevices).length);
  expect(qty('frame')).toBe(old.frames.reduce((n, r) => n + r.count, 0));
  expect(qty('box')).toBe(old.boxes.reduce((n, r) => n + r.count, 0));
  expect(Math.round(qty('cable') * 1000)).toBe(
    table.rows.reduce((sum, r) => sum + (r.lengthMm ?? 0), 0),
  );
  // Síť doplňuje racky a propojky, zásuvka a kabely už jsou ve společných řádcích.
  const network = runFeature('network_bom', p, itemOf, {}, opts) as {
    patchCords: number;
    rackDevices: unknown[];
  };
  expect(qty('patchCord')).toBe(2);
  expect(network.patchCords).toBe(2);
  expect(qty('rack')).toBe(network.rackDevices.length);
  // Zdivo souhlasí s kladečskými plány jednotlivých průběžných stěn.
  const seen = new Set<Id>();
  const plans = Object.values(p.walls).flatMap((w) => {
    if (!w.masonry || seen.has(w.id)) return [];
    const { view, draft, levels } = masonryView(p, w);
    for (const part of view.parts) seen.add(part.wall.id);
    const corners = masonryCorners(view.context, view.wall, draft);
    return [masonryPlan(view.length, w.heightMm, view.openings, draft, corners, levels.base)];
  });
  expect(plans.length).toBeGreaterThan(3);
  expect(qty('masonry')).toBe(plans.reduce((n, v) => n + v.pieces.length, 0));
  expect(qty('lintel')).toBe(1);
  expect(qty('ring')).toBeCloseTo(plans.reduce((n, v) => n + v.ring!.w, 0) / 1000, 3);
  expect(qty('insulation')).toBeGreaterThan(0);
  expect(new Set(lines.map((l) => l.trade))).toEqual(
    new Set(['electrical', 'knx', 'lighting', 'lowVoltage', 'construction']),
  );
  // Druhé podlaží nemá kladečské plány.
  expect(issues.filter((i) => i.code === 'noPlan')).toHaveLength(
    Object.values(p.walls).filter((w) => !w.masonry).length,
  );
});

it('od řádku ke zdroji a od prvku výkresu k jeho řádkům', () => {
  const { s, wall, cabinet, outlet } = house();
  const { p } = s;
  const { lines } = bomOf(p);
  for (const l of lines)
    for (const { at } of l.sources)
      expect(
        {
          device: p.devices,
          floor: p.floors,
          wall: p.walls,
          opening: p.openings,
          routeEdge: p.routeEdges,
          unit: p.units,
          room: p.rooms,
        }[at.kind][at.id],
        l.key,
      ).toBeTruthy();
  const groups = (id: Id) => entityBom(p, lines, id).map((l) => l.spec.group);
  expect(groups(wall.id)).toEqual(['masonry', 'lintel', 'ring', 'masonryAux', 'insulation']);
  expect(groups(Object.keys(p.openings)[0] as Id)).toEqual(['lintel']);
  expect(groups(cabinet)).toEqual(expect.arrayContaining(['device', 'rack', 'patchCord']));
  const socket = entityBom(p, lines, outlet);
  expect(socket.map((l) => l.spec.group)).toEqual(
    expect.arrayContaining(['device', 'box', 'cable', 'work']),
  );
  expect(socket.find((l) => l.spec.group === 'device')!.qty).toBe(1);
  expect(socket.find((l) => l.spec.group === 'cable')!.qty * 1000).toBeCloseTo(
    cableTable(p, opts)
      .rows.filter((r) => r.deviceId === outlet)
      .reduce((sum, r) => sum + r.lengthMm!, 0),
  );
});

it('místnosti a společné položky dají celek stejně v GUI, MCP a XLSX i po přenosu .edc', () => {
  const { s, led } = house();
  bomOf(s.p).lines.forEach((l, i) =>
    s.run(setMaterialPrice({ key: l.key, price: 10.07 + i * 3.33 })),
  );
  function snapshot(p: Project) {
    const { lines } = bomOf(p);
    const gui = roomComparison(p, lines, t);
    expect(gui.unpriced).toBe(0);
    expect(gui.mismatched).toEqual([]);
    expect(gui.rows).toHaveLength(Object.keys(p.rooms).length + 1);
    expect(gui.rows.every((r) => r.total > 0)).toBe(true);
    // Rozdíl smí vzniknout jen zaokrouhlením řádků místností na haléře.
    expect(Math.abs(gui.roundingCents)).toBeLessThanOrEqual((lines.length * gui.rows.length) / 2);
    for (const l of lines) {
      const parts = gui.rows.flatMap((r) =>
        filterBom([l], (v) => (v.roomId ?? 'none') === r.id).map((v) => v.qty),
      );
      expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(l.qty, 6);
    }
    const mcp = runFeature('bill_of_materials', p, itemOf, { sources: true, limit: 500 }, opts) as {
      total: number;
      totalCzk: number;
      items: { name: string; qty: number; totalCzk: number; sources: unknown[] }[];
      comparison: { sumCzk: number; roundingCzk: number };
    };
    const rows = lines.map((l) => bomRow(p, l, t));
    expect(mcp.items.map((l) => [l.name, l.qty, l.totalCzk])).toEqual(
      rows.map((r) => [r.name, r.qty, r.cost! / 100]),
    );
    expect(Math.round(mcp.totalCzk * 100)).toBe(gui.totalCents);
    expect(Math.round(mcp.comparison.sumCzk * 100)).toBe(gui.sumCents);
    const sheet = budgetSheet('x', rows, t, []).rows.slice(1, rows.length + 1);
    expect(sheet.map((r) => [r[0], r[2], r[5]])).toEqual(
      mcp.items.map((l) => [l.name, l.qty, l.totalCzk]),
    );
    const total = roomSheet(p, lines, t).rows.find((r) => r[0] === t('budget.checkTotal'))!;
    expect(total[3]).toBe(mcp.totalCzk);
    expect(bomWorkbook(p, DEFAULT_CATALOG_CZ, t)!.length).toBeGreaterThan(1000);
    return mcp;
  }
  const before = snapshot(s.p);
  const restored = loadEdc(saveEdc(s.p, { savedAt: '2026-01-01T00:00:00.000Z' })).project;
  expect(snapshot(restored)).toEqual(before);
  const one = runFeature(
    'bill_of_materials',
    s.p,
    itemOf,
    { entityId: led, group: 'device' },
    opts,
  );
  expect(one).toMatchObject({ total: 1, items: [{ qty: 2.5, unit: 'm' }] });
  expect(() => runFeature('bill_of_materials', s.p, itemOf, { roomId: 'chyba' }, opts)).toThrow(
    'Neznámá místnost',
  );
});

it('katalogová cena platí pro DIN, kabel i tvárnici, vlastní má přednost', () => {
  const { s } = house();
  const cable = cableTable(s.p, opts).rows.find((r) => r.kind === 'data')!;
  const p = structuredClone(s.p) as Project;
  p.catalogItems = [
    { catalog: 'din', kind: 'knxPsu', name: 'Zdroj', code: 'DIN-X', priceCzk: 240, parameters: {} },
    { catalog: 'cable', type: 'data', name: 'Datový', code: 'CAB-X', priceCzk: 12 },
    {
      catalog: 'block',
      name: 'Test 150',
      code: 'BL-X',
      priceCzk: 55,
      length: 500,
      height: 250,
      depth: 150,
    },
  ];
  p.lowVoltage.dataCableType = 'Datový';
  Object.values(p.panelDevices).find((d) => d.kind === 'knxPsu')!.modelCode = 'DIN-X';
  expect(cable).toBeTruthy();
  const { lines } = bomOf(p);
  const price = (group: string) =>
    lines.flatMap((l) => (l.spec.group === group && l.priceCzk !== null ? [l.priceCzk] : []));
  expect([price('panel'), price('cable'), price('masonry')]).toEqual([[240], [12], [55]]);
  const line = lines.find((l) => l.spec.group === 'masonry')!;
  expect(linePrice({ materialPricesCzk: { [line.key]: 0 } }, line)).toMatchObject({
    price: 0,
    own: true,
    cents: 0,
  });
});

it('povrchy místností a sádrokarton: rozpočet, prořez, balení a text poptávky', () => {
  const { s } = house();
  expect(bomOf(s.p).lines.some((l) => l.spec.group === 'finish')).toBe(false);
  s.run(
    addRoom({
      floorId: s.floorOf(0),
      name: 'Dílna',
      boundary: {
        kind: 'manual',
        polygon: [
          { x: 100, y: 100 },
          { x: 2100, y: 100 },
          { x: 2100, y: 1100 },
          { x: 100, y: 1100 },
        ],
      },
    }),
  );
  const [a, b] = finishQuantities(s.p).rooms.map((r) => ({ id: r.roomId }));
  s.run(
    setRoomFinish({
      ids: [a!.id, b!.id],
      finish: { floor: 'Dlažba', wallBase: 'Omítka', ceilingBase: 'Omítka', wallPaint: 'Malba' },
    }),
  );
  const { p } = s;
  const { rooms } = finishQuantities(p);
  const sum = (k: 'floorM2' | 'wallBaseM2') =>
    rooms.filter((r) => [a!.id, b!.id].includes(r.roomId)).reduce((n, r) => n + r[k], 0);
  const { lines } = bomOf(p);
  const find = (key: string) => lines.find((l) => l.key === key)!;
  const tiles = find('finish:["floor","Dlažba"]');
  expect(tiles.qty).toBeCloseTo(sum('floorM2'), 2);
  expect(tiles.sources.map((x) => x.roomId)).toEqual([a!.id, b!.id]);
  // omítka stěn a stropu je jeden materiál, ale dvě práce
  expect(find('finish:["base","Omítka"]').qty).toBeCloseTo(sum('floorM2') + sum('wallBaseM2'), 2);
  expect(find('work:finish:wallBase').qty).toBeCloseTo(sum('wallBaseM2'), 2);
  expect(find('work:finish:ceilingBase').qty).toBeCloseTo(sum('floorM2'), 2);
  expect(roomComparison(p, lines, t).mismatched).toEqual([]);

  s.run(setGroupWaste({ group: 'finish', pct: 10 }));
  s.run(updateCostItem({ key: tiles.key, packQty: 1.5 }));
  const cost = lineCost(s.p, tiles);
  expect(cost.buyQty).toBeGreaterThanOrEqual(tiles.qty * 1.1);
  expect(packsOf(cost)).toBe(Math.ceil((tiles.qty * 1.1) / 1.5 - 1e-6));

  const text = finishScopeText(s.p, 'floor', t);
  expect(text.split('\n')).toHaveLength(3);
  expect(text).toContain('Dlažba');
  expect(finishScopeText(s.p, 'floor', t, text.length - 1).split('\n')).toHaveLength(1);
  expect(finishScopeText(s.p, 'tile', t)).toBe('');
  expect(finishSheets(s.p, t).map((x) => x.rows.length)).toEqual([6, 1 + rooms.length]);
});
