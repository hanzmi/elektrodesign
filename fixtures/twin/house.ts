import {
  type Command,
  createSeededIdGenerator,
  createProject,
  execute,
  addFloor,
  saveStair,
  saveRoof,
  setFoundation,
  saveFoundationFeature,
} from '../../packages/core/src/index';
import {
  addWalls,
  addOpening,
  floorWalls,
  setFloorPlacement,
  roofSites,
  addRoutePath,
} from '../../packages/geometry/src/index';
export function buildTwin() {
  const ids = createSeededIdGenerator(343);
  let p = createProject({ name: 'Dům A1' }, ids);
  const run = (c: Command) => {
    p = execute(p, c, { ids, actor: 'user' }).state;
  };
  run(addFloor({ name: '1. NP', elevationMm: 0, clearHeightMm: 2700 }));
  const ground = p.floorOrder[0]!;
  const rectangle = (x: number, y: number, w: number, h: number) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  const base = rectangle(-4000, 0, 6000, 8000);
  run(addFloor({ name: '2. NP', elevationMm: 3000, clearHeightMm: 2600 }));
  const upper = p.floorOrder[1]!;
  run(setFloorPlacement({ floorId: upper, offsetMm: { x: 2000, y: 0 }, rotationDeg: 90 }));
  for (const floorId of [ground, upper]) {
    run(
      addWalls({
        floorId,
        points: floorId === ground ? base : rectangle(0, 0, 8000, 6000),
        closed: true,
        thicknessMm: 300,
        heightMm: 2700,
        type: 'exterior',
      }),
    );
    const wallId = floorWalls(p, floorId)[0]!.id;
    run(
      addOpening({
        wallId,
        kind: 'window',
        offsetMm: 1500,
        widthMm: 1200,
        heightMm: 1500,
        sillMm: 900,
      }),
    );
    if (floorId === ground)
      run(
        addOpening({
          wallId,
          kind: 'door',
          offsetMm: 4000,
          widthMm: 900,
          heightMm: 2100,
          sillMm: 0,
        }),
      );
  }
  run(
    addWalls({
      floorId: ground,
      points: [
        { x: -4000, y: 0 },
        { x: -7500, y: 0 },
        { x: -7500, y: 8000 },
        { x: -4000, y: 8000 },
      ],
      closed: false,
      thicknessMm: 300,
      heightMm: 2700,
      type: 'exterior',
    }),
  );
  run(
    saveStair({
      name: 'Schody',
      floorId: ground,
      x: -2000,
      y: 3000,
      flights: [8, 8],
      shape: 'half',
      widthMm: 900,
      treadMm: 250,
      riseMm: 3000,
    }),
  );
  run(
    saveRoof({
      name: 'Střecha',
      floorId: upper,
      outline: roofSites(p, upper)[0]!.outline,
      kind: 'gable',
      pitchDeg: 35,
    }),
  );
  run(
    setFoundation({
      outline: { kind: 'own', polygons: [rectangle(-7500, 0, 9500, 8000)] },
      slab: { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 },
    }),
  );
  run(
    saveFoundationFeature({
      kind: 'opening',
      shape: { kind: 'rect', x: -1000, y: 1000, widthMm: 300, lengthMm: 300, rotationDeg: 0 },
      cutsLayers: true,
      cutsMesh: true,
    }),
  );
  run(
    addRoutePath({
      floorId: ground,
      points: [
        { x: -1000, y: 1000 },
        { x: -1000, y: 4000 },
      ],
      laying: 'floorConduit',
      zMm: -250,
      pipe: { discipline: 'waste', medium: null, diameterMm: 100 },
    }),
  );
  return p;
}
