import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeFloor,
  renameProject,
} from '@ed/core';
import {
  addRoutePath,
  addWalls,
  createAssembly,
  placeDevice,
  removeDevice,
  saveCatalogItems,
  setRouteDiscipline,
} from '@ed/geometry';
import { createRack } from '@ed/lowvoltage';
import { beforeEach, describe, expect, it } from 'vitest';
import { addPanelDevice, connectDevice, createPanel, setCableType } from './index';
import { changedTrades } from './trades';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
let ids: ReturnType<typeof createSeededIdGenerator>;
let p: Project;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
/** Profese všech změn, které příkazy způsobí. */
function trades(...commands: Command[]) {
  const before = p;
  commands.forEach(run);
  const changes = changedTrades(before, p, itemOf);
  return { changes, all: [...new Set(changes.flatMap((c) => c.trades))].sort() };
}
function place(catalogCode: string, x: number, id = ids.next()) {
  return {
    id,
    command: placeDevice({
      id,
      floorId: p.floorOrder[0]!,
      catalogCode,
      placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
  };
}
const put = (code: string, x: number) => {
  const { id, command } = place(code, x);
  run(command);
  return id;
};
let socket: Id, light: Id, data: Id, breaker: Id;

beforeEach(() => {
  ids = createSeededIdGenerator(3);
  p = createProject({ name: 'Test' }, ids);
  if (!p.floorOrder.length) run(addFloor({ name: 'Přízemí' }));
  socket = put('GEN-ZAS-1', 0);
  light = put('GEN-SV-STROP', 1000);
  data = put('GEN-DZ-2', 71);
  run(createPanel({ deviceId: put('GEN-RZV', 3000), label: 'RP' }));
  breaker = ids.next();
  run(
    addPanelDevice({
      id: breaker,
      panelId: Object.keys(p.panels)[0] as Id,
      kind: 'breaker',
      label: 'FA1',
    }),
  );
});

describe('profese změn projektu', () => {
  it('beze změny nic nehlásí', () => {
    expect(changedTrades(p, p, itemOf)).toEqual([]);
  });

  it.each([
    ['GEN-ZAS-1', 'electrical'],
    ['GEN-SV-STROP', 'lighting'],
    ['GEN-DZ-2', 'lowVoltage'],
    ['GEN-KNX-TL1', 'knx'],
  ])('nový prvek %s patří profesi %s', (code, trade) => {
    const item = DEFAULT_CATALOG_CZ.items.find((i) => i.code.startsWith(code))!;
    expect(trades(place(item.code, 5000).command).all).toEqual([trade]);
  });

  it('stěna je stavba, smazané podlaží zasáhne i profese prvků na něm', () => {
    const floorId = p.floorOrder[0]!;
    const points = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ];
    expect(trades(addWalls({ floorId, points, thicknessMm: 300 })).all).toEqual(['construction']);
    run(addFloor({ name: 'Patro' }));
    expect(trades(removeFloor({ id: floorId })).all).toEqual(
      expect.arrayContaining(['construction', 'electrical', 'lighting', 'lowVoltage']),
    );
  });

  it('připojení se týká prvku i vývodu, se smazaným prvkem zaniká bez dalšího souhlasu', () => {
    const connect = connectDevice({
      deviceId: light,
      to: { kind: 'panelDevice', panelDeviceId: breaker, channel: 1 },
    });
    expect(trades(connect).all).toEqual(['electrical', 'lighting']);
    expect(trades(setCableType({ deviceId: light, kind: 'power', cableType: 'X' })).all).toEqual([
      'electrical',
    ]);
    const removed = trades(removeDevice({ id: light }));
    expect(Object.keys(p.connections)).toHaveLength(0);
    expect(removed.all).toEqual(['lighting']);
  });

  it('společný rámeček patří všem profesím svých členů', () => {
    const { changes } = trades(
      createAssembly({ deviceIds: [socket, data], orientation: 'horizontal', pitchMm: 71 }),
    );
    expect(changes.find((c) => c.entity === 'assemblies')!.trades).toEqual([
      'electrical',
      'lowVoltage',
    ]);
  });

  it('společná trasa patří silnoproudu i slaboproudu, oddělená jen jednomu', () => {
    const floorId = p.floorOrder[0]!;
    const points = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ];
    const add = addRoutePath({ floorId, points, zMm: 0, laying: 'floorConduit' });
    expect(trades(add).all).toEqual(['electrical', 'lowVoltage']);
    const id = Object.keys(p.routes)[0] as Id;
    run(setRouteDiscipline({ id, discipline: 'lowVoltage' }));
    expect(trades(setRouteDiscipline({ id, discipline: 'electrical' })).all).toEqual([
      'electrical',
      'lowVoltage',
    ]);
  });

  it('výrobky podle druhu, rack je slaboproud', () => {
    const item = (extra: object) => saveCatalogItems({ items: [extra as never] });
    expect(
      trades(item({ code: 'B', catalog: 'block', name: 'B', length: 1, height: 1, depth: 1 })).all,
    ).toEqual(['construction']);
    expect(trades(item({ ...itemOf('GEN-SV-STROP'), code: 'S' })).all).toEqual(['lighting']);
    expect(trades(item({ code: 'C', catalog: 'cable', name: 'C', type: 'data' })).all).toEqual([
      'lowVoltage',
    ]);
    const rack = put('GEN-DR', 7000);
    expect(trades(createRack({ deviceId: rack, label: 'DR1', heightU: 12 })).all).toEqual([
      'lowVoltage',
    ]);
  });

  it('společné nastavení nepatří žádné profesi', () => {
    expect(trades(renameProject({ name: 'Jiný' })).changes).toEqual([
      { entity: 'name', id: null, trades: [] },
    ]);
  });
});
