import { readFileSync } from 'node:fs';
import {
  type Project,
  createSeededIdGenerator,
  execute,
  placeIfcModel,
  removeIfcModel,
  saveRoof,
  setIfcModel,
  updateFloor,
} from '@ed/core';
import { placeIfc, setFloorPlacement } from '@ed/geometry';
import { decodeIfcMesh, encodeIfcMesh } from '@ed/import/ifc';
import { IfcMeshError, readIfcMesh } from '@ed/import/ifc-read';
import { loadEdc, projectAssetIds, readIfc, writeIfc } from '@ed/io';
import { IfcAPI } from 'web-ifc';
import { beforeAll, describe, expect, it } from 'vitest';

const ids = createSeededIdGenerator(5);
const run = (p: Project, c: Parameters<typeof execute>[1]) =>
  execute(p, c, { ids, actor: 'user' }).state;
const api = new IfcAPI();
let house: Project;
beforeAll(async () => {
  await api.Init();
  house = loadEdc(
    new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
  ).project;
  house = run(
    house,
    saveRoof({
      name: 'Střecha',
      floorId: house.floorOrder.at(-1)!,
      outline: [
        { x: 0, y: 1000 },
        { x: 9000, y: 1000 },
        { x: 9000, y: 8000 },
        { x: 0, y: 8000 },
      ],
      kind: 'gable',
      pitchDeg: 35,
    }),
  );
});
const file = (p: Project) => writeIfc(p, '2026-01-01T00:00:00').text;
const mesh = (text: string) => readIfcMesh(api, new TextEncoder().encode(text));

describe('model z IFC pro 3D', () => {
  it('střecha má tvar i polohu v osách 3D (x, výška, y projektu) a zápis drží data', () => {
    const m = mesh(file(house));
    const roof = m.groups.find((g) => g.type === 'IFCROOF')!;
    const axis = (i: number) => {
      const v = [...roof.positions].filter((_, k) => k % 3 === i).map((c) => c + m.origin[i]!);
      return [Math.min(...v), Math.max(...v)];
    };
    expect(axis(0)[0]).toBeCloseTo(0, 0);
    expect(axis(0)[1]).toBeCloseTo(9000, 0);
    expect(axis(2)[0]).toBeCloseTo(1000, 0);
    expect(axis(2)[1]).toBeCloseTo(8000, 0);
    expect(axis(1)[1]! - axis(1)[0]!).toBeGreaterThan(2000);
    expect(decodeIfcMesh(encodeIfcMesh(m))).toEqual(m);
  });

  it('poškozená příloha a prázdný soubor se poznají', () => {
    const bytes = encodeIfcMesh(mesh(file(house)));
    expect(decodeIfcMesh(bytes.slice(0, bytes.length - 8))).toBeNull();
    expect(decodeIfcMesh(new Uint8Array(3))).toBeNull();
    const empty = file(house).replace(
      /^#\d+ ?= ?IFC(WALL|SLAB|DOOR|WINDOW|ROOF|SPACE|STAIR|FOOTING)\(.*$/gm,
      '',
    );
    expect(() => mesh(empty)).toThrow(new IfcMeshError('empty'));
  });

  it('poloha: podle společného podlaží i po jeho posunu a otočení, jinak střed půdorysu', () => {
    const text = file(house);
    const { floors } = readIfc(text).data;
    const box = mesh(text);
    expect(placeIfc(house, floors, box)).toMatchObject({ xMm: 0, yMm: 0, zMm: 0, exact: true });
    const floorId = floors[0]!.id;
    let moved = run(
      house,
      setFloorPlacement({ floorId, offsetMm: { x: 500, y: 700 }, rotationDeg: 90 }),
    );
    moved = run(moved, updateFloor({ id: floorId, elevationMm: floors[0]!.elevationMm + 300 }));
    expect(placeIfc(moved, [floors[0]!], box)).toEqual({
      xMm: 500,
      yMm: 700,
      zMm: 300,
      rotationDeg: 90,
      exact: true,
    });
    // jiný projekt: žádné společné podlaží
    const other = floors.map((f) => ({ ...f, id: ids.next() }));
    expect(placeIfc(house, other, { min: [1e6, 0, 0], max: [1e6, 0, 0] }).exact).toBe(false);
  });

  it('příkazy: vložit, posunout, odebrat; příloha patří k projektu', () => {
    const at = { xMm: 0, yMm: 0, zMm: 0, rotationDeg: 0 };
    let p = run(house, setIfcModel({ name: 'dum.ifc', assetId: 'ifc/a.mesh', ...at }));
    expect(projectAssetIds(p)).toContain('ifc/a.mesh');
    p = run(p, placeIfcModel({ xMm: 250 }));
    expect(p.ifcModel).toMatchObject({ xMm: 250, yMm: 0, name: 'dum.ifc' });
    p = run(p, removeIfcModel({}));
    expect(p.ifcModel).toBeUndefined();
    expect(() => run(p, placeIfcModel({ xMm: 1 }))).toThrow('nemá vložený model');
  });
});
