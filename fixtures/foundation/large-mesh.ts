import {
  createProject,
  createSeededIdGenerator,
  execute,
  addFloor,
  setFoundation,
  saveMeshLayer,
  saveMeshSheet,
  type Command,
} from '../../packages/core/src/index';

export function largeMeshProject() {
  const ids = createSeededIdGenerator(2981);
  let p = createProject({ name: 'Zkušební deska' }, ids);
  const run = (c: Command) => {
    p = execute(p, c, { ids, actor: 'user' }).state;
  };
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const extent = [
    { x: 0, y: 0 },
    { x: 24000, y: 0 },
    { x: 24000, y: 18000 },
    { x: 0, y: 18000 },
  ];
  run(
    setFoundation({
      outline: { kind: 'own', polygons: [extent] },
      slab: { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 },
    }),
  );
  run(
    saveMeshSheet({
      name: 'Zkušební',
      lengthMm: 3000,
      widthMm: 2000,
      pitchLMm: 150,
      pitchWMm: 150,
    }),
  );
  run(
    saveMeshLayer({
      name: 'Pole',
      sheetId: p.foundation!.sheets[0]!.id,
      position: 'bottom',
      edgeCoverMm: 0,
      extent,
      overlap: { unit: 'mesh', rule: 'edges', l: 2, w: 2 },
    }),
  );
  return p;
}
