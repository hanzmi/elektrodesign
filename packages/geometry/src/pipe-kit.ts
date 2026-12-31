import {
  type Command,
  type Id,
  type PipeProductInput,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  savePipeProduct,
  savePipeProfile,
} from '@ed/core';
import { addPipeParts, savePipeRun } from './pipe-commands';
import { pipeAssemblies } from './pipes';

/** Čísla jsou smyšlená, neodpovídají žádnému výrobku. */
export function pipeKit() {
  const ids = createSeededIdGenerator(9);
  let p: Project = createProject({ name: 'Test' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1. NP', elevationMm: 0 }));
  const floorId = p.floorOrder[0]!;
  const profile = (name: string, odMm: number, wallMm: number, depthMm: number | null) => {
    run(savePipeProfile({ name, odMm, wallMm, depthMm }));
    return p.pipework!.profiles.at(-1)!.id;
  };
  const a = profile('A 110', 110, 3, 60);
  const b = profile('A 160', 160, 4, 80);
  const product = (x: PipeProductInput) => {
    run(savePipeProduct(x));
    return p.pipework!.products.at(-1)!.id;
  };
  const spigot = (profileId: Id) => ({ joint: 'spigot' as const, profileId });
  const socket = (profileId: Id) => ({ joint: 'socket' as const, profileId });
  const pipe = (lengthMm: number, lengthKind: 'total' | 'laid' = 'total', profileId = a) =>
    product({
      name: `Trubka ${lengthMm}`,
      family: 'pipe',
      dims: { lengthMm, lengthKind },
      ends: [{ ...spigot(profileId), cut: true }, socket(profileId)],
    });
  const elbow = (angleDeg: number) =>
    product({
      name: `Koleno ${angleDeg}`,
      family: 'elbow',
      dims: { angleDeg, z0Mm: 90, z1Mm: 40 },
      ends: [spigot(a), socket(a)],
    });
  const start = { x: 0, y: 0, zMm: -1000, azimuthDeg: 0, risePct: 0, vertical: null };
  const begin = (x: Partial<Parameters<typeof savePipeRun>[0]> = {}) => {
    run(savePipeRun({ floorId, start, startEnd: { joint: 'socket', profileId: a }, ...x }));
    return p.pipework!.runs.at(-1)!.id;
  };
  const add = (
    runId: Id,
    on: { partId: Id; end: number } | null,
    ...parts: Parameters<typeof addPipeParts>[0]['parts']
  ) => {
    run(addPipeParts({ runId, on, parts }));
    return p.pipework!.runs.find((x) => x.id === runId)!.parts.at(-1)!.id;
  };
  return {
    ...{ a, b, floorId, start, run, product, pipe, elbow, spigot, socket, begin, add },
    get p() {
      return p;
    },
    get list() {
      return pipeAssemblies(p);
    },
    part: (id: Id) =>
      pipeAssemblies(p)
        .flatMap((x) => x.parts)
        .find((x) => x.part.id === id)!,
    codes: (i = 0) => pipeAssemblies(p)[i]!.issues.map((x) => x.code),
  };
}
