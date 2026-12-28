import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { addRackDevice, createRack, linkPort, setRackLink } from '@ed/lowvoltage';
import { describe, expect, it } from 'vitest';
import { patchList, patchListCells, rackDocumentSheets } from './rack-documents';
import type { CableRow } from './routing/table';

const tr = (k: string) => k;
const META = { date: '28. 12. 2026' };
const names = (id: Id) => 'prvek ' + id.slice(-2);

/** Dva racky; na patch panelu prvního je `count` zásuvek, switche jsou propojené. */
function setup(count = 12) {
  const ids = createSeededIdGenerator(7);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Parameters<typeof execute>[1]) => (p = execute(p, c, user).state);
  run(addFloor({ name: '1.NP' }));
  const place = (catalogCode: string, x: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const rack = (label: string, x: number) => {
    const rackId = ids.next();
    run(createRack({ id: rackId, deviceId: place('GEN-DR', x), label, heightU: 42 }));
    const sw = ids.next();
    run(addRackDevice({ id: sw, rackId, kind: 'switch', modelCode: 'USW-Pro-24-PoE' }));
    return { rackId, sw };
  };
  const a = rack('DR1', 0);
  const b = rack('DR2', 9000);
  const panels: Id[] = [];
  const devices: Id[] = [];
  for (let i = 0; i < count; i++) {
    if (i % 24 === 0) {
      panels.push(ids.next());
      run(addRackDevice({ id: panels.at(-1)!, rackId: a.rackId, kind: 'patchPanel', ports: 24 }));
    }
    devices.push(place('GEN-KAM', i * 100));
    run(
      linkPort({
        deviceId: devices[i]!,
        kind: 'data',
        port: 0,
        rackDeviceId: panels.at(-1)!,
        rackPort: i % 24,
        ...(i === 0 ? { switchDeviceId: a.sw, switchPort: 4 } : {}),
      }),
    );
  }
  run(
    setRackLink({
      id: ids.next(),
      a: { rackDeviceId: a.sw, port: 24 },
      b: { rackDeviceId: b.sw, port: 24 },
      medium: 'fiber',
      lengthM: 15,
    }),
  );
  return { p, a, b, devices };
}

const cable = (deviceId: Id) =>
  ({ deviceId, kind: 'data', port: 0, cableType: 'Cat6', lengthMm: 12340 }) as CableRow;

describe('patch list a štítky racků', () => {
  it('řádky podle portů, kabel, switch a propojení racků', () => {
    const { p, a, b, devices } = setup();
    const list = patchList(p, [cable(devices[0]!)], names);
    // přirozené řazení: port 2 před portem 10
    expect(list.rows.map((r) => r.port.slice(-2))).toEqual(
      Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')),
    );
    expect(list.rows[0]).toMatchObject({
      device: names(devices[0]!),
      devicePort: 1,
      floor: '1.NP',
      cableType: 'Cat6',
      lengthMm: 12340,
    });
    expect(list.rows[0]!.port).toMatch(/^DR1\//);
    expect(list.rows[0]!.switchPort).toMatch(/\.5$/);
    expect(list.rows[1]).toMatchObject({ cableType: null, lengthMm: null, switchPort: null });
    expect(list.links).toHaveLength(1);
    expect(list.links[0]!.from).toMatch(/^DR1\/.*\.25$/);

    expect(patchList(p, [], names, a.rackId).rows).toHaveLength(12);
    const other = patchList(p, [], names, b.rackId);
    expect(other.rows).toHaveLength(0);
    expect(other.links).toHaveLength(1);
  });

  it('buňky: délka v metrech, propojení na konci', () => {
    const { p, devices } = setup();
    const cells = patchListCells(patchList(p, [cable(devices[0]!)], names), tr);
    expect(cells).toHaveLength(1 + 12 + 1);
    expect(cells.every((r) => r.length === cells[0]!.length)).toBe(true);
    expect(cells[1]![6]).toBe(12.3);
    expect(cells.at(-1)![6]).toBe(15);
  });

  it('dva štítky na kabel, nic nepřesahuje list ani razítko', () => {
    const { p } = setup(60);
    const list = patchList(p, [], names);
    const sheets = rackDocumentSheets(p, list, tr, META);
    const labels = sheets.filter((s) => s.width === 210);
    expect(labels.length).toBeGreaterThan(1);
    const rects = labels.flatMap((s) =>
      s.items.flatMap((i) => (i.kind === 'rect' && i.stroke === 'thin' ? [i] : [])),
    );
    expect(rects).toHaveLength(2 * 61);
    for (const r of rects) {
      expect(r.x + r.w).toBeLessThanOrEqual(200);
      expect(r.y + r.h).toBeLessThanOrEqual(297 - 10 - 40);
    }
    for (const s of sheets.filter((x) => x.width === 297))
      for (const i of s.items)
        if (i.kind === 'line')
          for (const [x, y] of i.pts) {
            expect(x).toBeLessThanOrEqual(287);
            expect(y).toBeLessThanOrEqual(200);
          }
  });

  it('bez propojení jen prázdný patch list', () => {
    const p = createProject({ name: 'Nic' }, createSeededIdGenerator(1));
    const sheets = rackDocumentSheets(p, patchList(p, [], names), tr, META);
    expect(sheets).toHaveLength(1);
    expect(sheets[0]!.items.some((i) => i.kind === 'text' && i.text === 'patchList.none')).toBe(
      true,
    );
  });
});
