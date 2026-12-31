import { readFileSync } from 'node:fs';
import {
  type Id,
  type Project,
  createProject,
  createSeededIdGenerator,
  execute,
  saveFoundationStrip,
  saveRoof,
  saveStair,
} from '@ed/core';
import {
  type BuildingData,
  approvePassage,
  diffBuilding,
  mergeBuilding,
  pickBuilding,
  savePassage,
  setFloorPlacement,
} from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { IfcError, guidToId, idToGuid, readIfc, writeIfc } from './ifc';
import { loadEdc } from './edc';
import { projectSchema } from './schema';
import { encodeStepText, readStep } from './step';

const AT = '2026-01-01T00:00:00';
const ids = createSeededIdGenerator(9);
const run = (p: Project, command: Parameters<typeof execute>[1]) =>
  execute(p, command, { ids, actor: 'user' }).state;
let house: Project;
beforeEach(() => {
  house = loadEdc(
    new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
  ).project;
});

it('základy, schody a střecha se zapíšou, zpět se nečtou a nehlásí se jako ztráta', () => {
  let p = house;
  const floorId = p.floorOrder.at(-1)!;
  const wallIds = Object.values(p.walls).map((w) => w.id);
  p = run(p, saveFoundationStrip({ name: 'Pas', widthMm: 500, heightMm: 800, wallIds }));
  p = run(
    p,
    saveRoof({
      name: 'Střecha',
      floorId,
      outline: [
        { x: 0, y: 0 },
        { x: 9000, y: 0 },
        { x: 9000, y: 7000 },
        { x: 0, y: 7000 },
      ],
      kind: 'gable',
      pitchDeg: 35,
    }),
  );
  p = run(
    p,
    saveStair({
      name: 'Schody',
      floorId,
      x: 1000,
      y: 1000,
      flights: [8, 8],
      shape: 'half',
      widthMm: 900,
      treadMm: 250,
      riseMm: 2880,
    }),
  );
  const { text, written } = writeIfc(p, AT);
  expect(written['IFCSTAIR']).toBe(1);
  expect(written['IFCROOF']).toBe(1);
  expect(written['IFCFOOTING']).toBeGreaterThan(0);
  // dvě roviny po čtyřech bocích, spodku a vršku
  expect([...readStep(text).entities.values()].filter((e) => e.type === 'IFCFACE')).toHaveLength(
    12,
  );
  const lost = readIfc(text).lost.map((x) => x.reason);
  expect(lost).toEqual(readIfc(writeIfc(house, AT).text).lost.map((x) => x.reason));
});

describe('STEP', () => {
  it('texty, vnořené hodnoty a komentáře', () => {
    const text = "Žluťoučký 'kůň' \\ 🏠";
    const { schema, entities } = readStep(
      `ISO-10303-21;\nHEADER;FILE_SCHEMA(('IFC4'));ENDSEC;\nDATA;/* #9=X(); */\n#1 = IFCTEST(${encodeStepText(text)},$,*,.T.,-1.5E-3,(1,(#2)),IFCLABEL('a;b)'));\nENDSEC;END-ISO-10303-21;`,
    );
    expect(schema).toBe('IFC4');
    expect(entities.get(1)!.args).toEqual([
      text,
      null,
      null,
      { enum: 'T' },
      -0.0015,
      [1, [{ ref: 2 }]],
      { type: 'IFCLABEL', args: ['a;b)'] },
    ]);
    expect(encodeStepText('ž')).toBe("'\\X2\\017E\\X0\\'");
  });

  it('neplatný, neúplný a cizí soubor skončí srozumitelnou chybou', () => {
    const code = (s: string) => {
      try {
        readIfc(s);
      } catch (e) {
        return e instanceof IfcError ? e.code : e;
      }
      return null;
    };
    const full = writeIfc(house, AT).text;
    expect(code('PK')).toBe('format');
    expect(code(full.slice(0, full.length / 2))).toBe('format');
    expect(code(full.replace("'IFC4'", "'AP214'"))).toBe('schema');
    expect(code(full.replaceAll('.LENGTHUNIT.', '.MASSUNIT.'))).toBe('units');
    expect(code(full.replaceAll('IFCBUILDINGSTOREY(', 'IFCZONE('))).toBe('empty');
  });
});

it('ID: ULID a IFC GUID tam i zpět', () => {
  for (const id of [
    '00000000000000000000000000',
    '7ZZZZZZZZZZZZZZZZZZZZZZZZZ',
    ids.next(),
  ] as Id[]) {
    const guid = idToGuid(id);
    expect(guid).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/);
    expect(guidToId(guid)).toBe(id);
  }
  expect(guidToId('krátké')).toBeNull();
  expect(guidToId('4' + '0'.repeat(21))).toBeNull();
});

describe('přenos ukázkového domu', () => {
  const withPassages = (p: Project) => {
    const floorId = p.floorOrder[0]!;
    const w = Object.values(p.walls).find((x) => x.floorId === floorId)!;
    const [a, b] = [p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!];
    const base = { floorId, name: 'VZT č. 1' };
    let next = run(
      p,
      savePassage({
        ...base,
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        zMm: 2200,
        shape: 'rect',
        widthMm: 400,
        heightMm: 150,
      }),
    );
    next = run(
      next,
      savePassage({
        ...base,
        x: a.x + 900,
        y: a.y + 700,
        zMm: null,
        shape: 'round',
        widthMm: 125,
        heightMm: 125,
      }),
    );
    return next;
  };

  it('do prázdného projektu: stejná geometrie, podlaží, prostupy i ID', () => {
    let p = withPassages(house);
    p = run(
      p,
      setFloorPlacement({
        floorId: p.floorOrder[1]!,
        offsetMm: { x: 1200, y: -350 },
        rotationDeg: 12,
      }),
    );
    const { text, written, lost } = writeIfc(p, AT);
    expect(written).toMatchObject({
      IFCBUILDINGSTOREY: p.floorOrder.length,
      IFCWALL: Object.keys(p.walls).length,
      IFCOPENINGELEMENT: Object.keys(p.openings).length,
      IFCSPACE: Object.keys(p.rooms).length,
      IFCBUILDINGELEMENTPROXY: 2,
    });
    expect(lost.map((l) => l.group)).toEqual(
      expect.arrayContaining(['devices', 'panels', 'routes']),
    );
    // stejný projekt dá stejný soubor
    expect(writeIfc(p, AT).text).toBe(text);

    const file = readIfc(text);
    expect(file.lost).toEqual([]);
    // proti původnímu projektu se nic nezměnilo ani neubylo
    expect(diffBuilding(p, file.data)).toMatchObject({ changes: [], missing: [] });

    const target = createProject({ name: 'Nový' }, ids);
    const got = run(target, mergeBuilding(file.data));
    expect(projectSchema.safeParse(got).error).toBeUndefined();
    expect(got.floorOrder).toEqual(p.floorOrder);
    for (const w of Object.values(p.walls)) {
      const g = got.walls[w.id]!;
      for (const k of ['startNode', 'endNode'] as const) {
        expect(g[k]).toBe(w[k]);
        expect(got.wallNodes[g[k]]!.x).toBeCloseTo(p.wallNodes[w[k]]!.x, 2);
        expect(got.wallNodes[g[k]]!.y).toBeCloseTo(p.wallNodes[w[k]]!.y, 2);
      }
      expect(g.thicknessMm).toBeCloseTo(w.thicknessMm, 2);
      expect(g).toMatchObject({ heightMm: w.heightMm, type: w.type, layers: w.layers });
    }
    for (const o of Object.values(p.openings)) {
      const g = got.openings[o.id]!;
      for (const k of ['offsetMm', 'widthMm', 'heightMm', 'sillMm'] as const)
        expect(g[k]).toBeCloseTo(o[k], 2);
      expect(g).toMatchObject({ wallId: o.wallId, kind: o.kind, swing: o.swing, code: o.code });
    }
    for (const r of Object.values(p.rooms))
      expect(got.rooms[r.id]).toMatchObject({
        boundary: r.boundary,
        name: r.name,
        number: r.number,
        clearHeightMm: r.clearHeightMm,
      });
    for (const s of Object.values(p.passages)) {
      const g = got.passages[s.id]!;
      expect([g.x, g.y, g.zMm, g.widthMm, g.heightMm, g.shape]).toEqual([
        expect.closeTo(s.x, 1),
        expect.closeTo(s.y, 1),
        s.zMm === null ? null : expect.closeTo(s.zMm, 1),
        expect.closeTo(s.widthMm, 0),
        expect.closeTo(s.heightMm, 0),
        s.shape,
      ]);
    }
    // opakované převzetí už nemá co měnit
    expect(diffBuilding(got, file.data).changes).toEqual([]);
  });

  it('stavba není zrcadlená: y projektu dolů je y IFC nahoru', () => {
    const { text } = writeIfc(house, AT);
    const { entities } = readStep(text);
    const w = Object.values(house.walls)[0]!;
    const n = house.wallNodes[w.startNode]!;
    const wall = [...entities.values()].find((e) => e.args[0] === idToGuid(w.id))!;
    const ref = (v: unknown) => entities.get((v as { ref: number }).ref)!;
    expect(ref(ref(ref(wall.args[5]).args[1]).args[0]).args[0]).toEqual([n.x, -n.y || 0, 0]);
  });

  it('změna z jiného programu: jen vybrané, zamčené ne, nic nemaže', () => {
    let p = withPassages(house);
    const passage = Object.values(p.passages).find((s) => s.zMm !== null)!;
    p = run(p, approvePassage({ id: passage.id, approval: { by: 'Statik', on: '2026-01-02' } }));
    const { data } = readIfc(writeIfc(p, AT).text);
    const wall = data.walls[0]!;
    const changed: BuildingData = {
      ...data,
      walls: data.walls.slice(0, 2).map((w, i) => (i ? w : { ...w, heightMm: w.heightMm + 100 })),
      passages: data.passages.map((s) => (s.id === passage.id ? { ...s, widthMm: 500 } : s)),
    };
    const diff = diffBuilding(p, changed);
    expect(diff.changes.map((c) => [c.id, c.state])).toEqual([
      [wall.id, 'changed'],
      [passage.id, 'changed'],
    ]);
    expect(diff.missing).toHaveLength(data.walls.length - 2);

    const only = run(p, mergeBuilding(pickBuilding(changed, new Set([wall.id]), p)));
    expect(only.walls[wall.id]).toEqual({
      ...p.walls[wall.id],
      heightMm: wall.heightMm + 100,
    });
    expect(only.passages).toEqual(p.passages);
    expect(Object.keys(only.walls)).toHaveLength(Object.keys(p.walls).length);
    // změněný prostup potřebuje nové schválení
    const all = run(p, mergeBuilding(changed));
    expect(all.passages[passage.id]).toMatchObject({ widthMm: 500, approval: null });

    const locked = {
      ...p,
      walls: { ...p.walls, [wall.id]: { ...p.walls[wall.id]!, locked: true } },
    };
    expect(diffBuilding(locked, changed).changes[0]!.state).toBe('locked');
    expect(() => run(locked, mergeBuilding(changed))).toThrow('Zamčené');
  });

  it('vybraný otvor si vezme stěnu, uzly i podlaží', () => {
    const { data } = readIfc(writeIfc(house, AT).text);
    const target = createProject({ name: 'Nový' }, ids);
    const o = data.openings[0]!;
    const part = pickBuilding(data, new Set([o.id]), target);
    expect([part.openings, part.walls, part.wallNodes, part.floors].map((x) => x.length)).toEqual([
      1, 1, 2, 1,
    ]);
    expect(run(target, mergeBuilding(part)).openings[o.id]!.wallId).toBe(o.wallId);
  });
});

/** IFC2x3 v metrech: stěna 5 × 0,3 × 2,8 m s osou na líci, okno, dveře, místnost, střecha. */
const FOREIGN = `ISO-10303-21;
HEADER;FILE_DESCRIPTION((''),'2;1');FILE_NAME('','',(''),(''),'','','');FILE_SCHEMA(('IFC2X3'));ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Cizi',$,$,$,$,(#5),#2);
#2=IFCUNITASSIGNMENT((#3));
#3=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#5=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#6=IFCAXIS2PLACEMENT3D(#7,$,$);
#7=IFCCARTESIANPOINT((0.,0.,0.));
#8=IFCDIRECTION((0.,0.,1.));
#9=IFCLOCALPLACEMENT($,#10);
#10=IFCAXIS2PLACEMENT3D(#11,$,$);
#11=IFCCARTESIANPOINT((0.,0.,3.));
#12=IFCBUILDINGSTOREY('0YvctVUKr0kugbFTf53O9M',$,'2.NP',$,$,#9,$,$,.ELEMENT.,3.);
#20=IFCLOCALPLACEMENT(#9,#21);
#21=IFCAXIS2PLACEMENT3D(#22,#8,#23);
#22=IFCCARTESIANPOINT((1.,2.,0.));
#23=IFCDIRECTION((0.,1.,0.));
#24=IFCWALLSTANDARDCASE('0YvctVUKr0kugbFTf53O9N',$,'W1',$,$,#20,#25,$);
#25=IFCPRODUCTDEFINITIONSHAPE($,$,(#26,#30));
#26=IFCSHAPEREPRESENTATION(#5,'Axis','Curve2D',(#27));
#27=IFCPOLYLINE((#28,#29));
#28=IFCCARTESIANPOINT((0.,0.));
#29=IFCCARTESIANPOINT((5.,0.));
#30=IFCSHAPEREPRESENTATION(#5,'Body','SweptSolid',(#31));
#31=IFCEXTRUDEDAREASOLID(#32,#6,#8,2.8);
#32=IFCRECTANGLEPROFILEDEF(.AREA.,$,#33,5.,0.3);
#33=IFCAXIS2PLACEMENT2D(#34,$);
#34=IFCCARTESIANPOINT((2.5,0.15));
#40=IFCOPENINGELEMENT('0YvctVUKr0kugbFTf53O9O',$,'O1',$,$,#41,#43,$);
#41=IFCLOCALPLACEMENT(#20,#6);
#43=IFCPRODUCTDEFINITIONSHAPE($,$,(#44));
#44=IFCSHAPEREPRESENTATION(#5,'Body','SweptSolid',(#45));
#45=IFCEXTRUDEDAREASOLID(#46,#47,#8,0.5);
#46=IFCRECTANGLEPROFILEDEF(.AREA.,$,#48,1.5,1.2);
#47=IFCAXIS2PLACEMENT3D(#49,#50,#51);
#48=IFCAXIS2PLACEMENT2D(#28,$);
#49=IFCCARTESIANPOINT((2.,0.4,1.5));
#50=IFCDIRECTION((0.,-1.,0.));
#51=IFCDIRECTION((1.,0.,0.));
#52=IFCRELVOIDSELEMENT('0YvctVUKr0kugbFTf53O9P',$,$,$,#24,#40);
#53=IFCWINDOW('0YvctVUKr0kugbFTf53O9Q',$,'Okno',$,$,#41,$,$,1.2,1.5);
#54=IFCRELFILLSELEMENT('0YvctVUKr0kugbFTf53O9R',$,$,$,#40,#53);
#60=IFCSPACE('0YvctVUKr0kugbFTf53O9S',$,'201',$,$,#9,#61,'Pokoj',.ELEMENT.,.INTERNAL.,$);
#61=IFCPRODUCTDEFINITIONSHAPE($,$,(#62));
#62=IFCSHAPEREPRESENTATION(#5,'Body','SweptSolid',(#63));
#63=IFCEXTRUDEDAREASOLID(#64,#6,#8,2.6);
#64=IFCRECTANGLEPROFILEDEF(.AREA.,$,#48,4.,3.);
#70=IFCROOF('0YvctVUKr0kugbFTf53O9T',$,'Strecha',$,$,#9,$,$,.GABLE_ROOF.);
#71=IFCWALL('0YvctVUKr0kugbFTf53O9U',$,'BRep',$,$,#9,#72,$);
#72=IFCPRODUCTDEFINITIONSHAPE($,$,(#73));
#73=IFCSHAPEREPRESENTATION(#5,'Body','Brep',(#74));
#74=IFCFACETEDBREP(#75);
#80=IFCRELCONTAINEDINSPATIALSTRUCTURE('0YvctVUKr0kugbFTf53O9V',$,$,$,(#24,#53,#70,#71),#12);
#81=IFCRELAGGREGATES('0YvctVUKr0kugbFTf53O9W',$,$,$,#12,(#60));
ENDSEC;
END-ISO-10303-21;`;

it('cizí IFC2x3 v metrech: osa na líci, svislý profil okna a seznam ztrát', () => {
  const { data, lost, schema } = readIfc(FOREIGN);
  expect(schema).toBe('IFC2X3');
  const [wall] = data.walls;
  expect(data.floors).toEqual([
    expect.objectContaining({ name: '2.NP', elevationMm: 3000, clearHeightMm: 2800 }),
  ]);
  expect(wall).toMatchObject({
    thicknessMm: 300,
    heightMm: 2800,
    id: guidToId('0YvctVUKr0kugbFTf53O9N'),
  });
  // osa vede na sever, tloušťka na západ od ní; projekt má y opačně
  const node = (id: Id) => data.wallNodes.find((n) => n.id === id)!;
  expect(node(wall!.startNode)).toMatchObject({ x: 850, y: -2000 });
  expect(node(wall!.endNode)).toMatchObject({ x: 850, y: -7000 });
  expect(data.openings).toEqual([
    expect.objectContaining({
      kind: 'window',
      offsetMm: 2000,
      widthMm: 1500,
      heightMm: 1200,
      sillMm: 900,
    }),
  ]);
  expect(data.rooms).toEqual([
    expect.objectContaining({ number: '201', name: 'Pokoj', clearHeightMm: 2600 }),
  ]);
  expect(lost).toEqual([
    { type: 'IFCBUILDINGSTOREY', reason: 'height', count: 1 },
    { type: 'IFCROOF', reason: 'entity', count: 1 },
    { type: 'IFCWALL', reason: 'shape', count: 1 },
  ]);
  const p = run(createProject({ name: 'Nový' }, ids), mergeBuilding(data));
  expect(projectSchema.safeParse(p).error).toBeUndefined();
});

it('podvržené vlastní údaje a neplatná data projekt nepoškodí', () => {
  const { text } = writeIfc(house, AT);
  const bad = readIfc(text.replaceAll('"type":"', '"type":"x').replaceAll('"kind":"', '"kind":"y'));
  const p = run(createProject({ name: 'Nový' }, ids), mergeBuilding(bad.data));
  expect(projectSchema.safeParse(p).error).toBeUndefined();
  expect(Object.keys(p.walls)).toHaveLength(Object.keys(house.walls).length);
  const { data } = readIfc(text);
  const lost = { ...data, wallNodes: [] };
  expect(() => run(createProject({ name: 'Nový' }, ids), mergeBuilding(lost))).toThrow('uzel');
});
