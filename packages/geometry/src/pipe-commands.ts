import {
  CommandError,
  type Id,
  type PipeEndSpec,
  type PipePart,
  type PipeProduct,
  type PipeRun,
  type Pipework,
  type Project,
  PIPE_END_STATES,
  createSeededIdGenerator,
  execute,
  type PipeProductInput,
  defineCommand,
  emptyPipework,
  isId,
  isPipeStick,
  pipeEndMarkSchema,
  pipePartSchema,
  pipePassageSchema,
  pipeProductFrom,
  pipeRunFields,
  pipeRunSchema,
  pipeTargetSchema,
} from '@ed/core';
import { type Draft, current, original } from 'immer';
import { z } from 'zod';
import {
  type PipeAssembly,
  type PipeMate,
  type PipeTurn,
  type PlacedPipe,
  computePipeAssemblies,
  movedLockedPipe,
  pipeAssemblies,
  pipeLocalEnds,
  pipeRoll,
  pipeStartFrame,
} from './pipes';

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const index = z.int().min(0).max(7);
type D = Draft<Project>;

const workOf = (d: D): Pipework => {
  if (!d.pipework) throw new CommandError('Projekt nemá žádnou sestavu potrubí.');
  return d.pipework as Pipework;
};
function runOf(d: D, runId: Id): PipeRun {
  const run = workOf(d).runs.find((x) => x.id === runId);
  if (!run) throw new CommandError('Sestava potrubí neexistuje.');
  return run;
}
function partOf(d: D, partId: Id): { run: PipeRun; part: PipePart } {
  for (const run of d.pipework?.runs ?? []) {
    const part = run.parts.find((x) => x.id === partId);
    if (part) return { run: run as PipeRun, part };
  }
  throw new CommandError('Díl potrubí neexistuje.');
}
const open = (run: PipeRun, part?: PipePart) => {
  if (run.locked) throw new CommandError(`Sestava ${run.name} je zamčená.`);
  if (part?.locked) throw new CommandError('Díl je zamčený.');
};
const productOf = (work: Pipework, productId: Id): PipeProduct => {
  const x = work.products.find((v) => v.id === productId);
  if (!x) throw new CommandError('Výrobek neexistuje.');
  return x;
};
const plain = (d: D) => current(d) as Project;
/** Zamčené díly musí po změně zůstat na místě; návrh je neposune ani nenatáhne. */
function keepLocked(d: D) {
  const locked = (v: Pipework | undefined) =>
    v?.runs.some((r) => r.locked || r.parts.some((x) => x.locked));
  const before = original(d) as Project;
  if (!locked(before.pipework)) return;
  const moved = movedLockedPipe(computePipeAssemblies(before), computePipeAssemblies(plain(d)));
  if (moved) throw new CommandError(`Změna by posunula zamčený díl ${moved.mark}.`);
}

/** Smí se dva konce spojit? Vrací důvod, proč ne. */
export function pipeMisfit(
  a: Pick<PipeEndSpec, 'joint' | 'profileId'>,
  b: Pick<PipeEndSpec, 'joint' | 'profileId'>,
): 'joint' | 'profile' | null {
  if (a.joint === b.joint) return 'joint';
  return a.profileId === b.profileId ? null : 'profile';
}
const MISFIT = {
  joint: 'Dvě hrdla ani dva hladké konce nejdou spojit bez spojky.',
  profile: 'Konce mají různý profil spoje, je potřeba přechodka.',
};

const runInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(pipeRunFields).partial().shape,
});
/** Založí sestavu, nebo změní poslaná pole; díly se nemění. */
export const savePipeRun = defineCommand<z.infer<typeof runInput>>(
  'pipework.saveRun',
  (d, input, ctx) => {
    putRun(d, input, () => ctx.ids.next());
  },
  runInput,
);
function putRun(d: D, { id: old, ...changes }: z.infer<typeof runInput>, nextId: () => Id): Id {
  d.pipework ??= emptyPipework();
  const work = workOf(d);
  const before = old ? runOf(d, old) : undefined;
  if (before && !(Object.keys(changes).length === 1 && changes.locked === false)) open(before);
  const number = work.runs.length + 1;
  const parsed = pipeRunSchema.safeParse({
    name: `Kanalizace ${number}`,
    use: 'sewage',
    from: 'outlet',
    startTarget: null,
    startEnd: null,
    minSlopePct: null,
    replaces: [],
    locked: false,
    note: '',
    parts: [],
    ...(before && plainRun(before)),
    ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
    id: old ?? nextId(),
  });
  if (!parsed.success) throw new CommandError('Zadejte název a začátek sestavy.');
  const next = parsed.data;
  if (!d.floors[next.floorId]) throw new CommandError('Podlaží neexistuje.');
  if ((next.start.risePct === null) !== (next.start.vertical !== null))
    throw new CommandError('Začátek má buď spád, nebo svislý směr.');
  if (next.startEnd && !work.profiles.some((x) => x.id === next.startEnd!.profileId))
    throw new CommandError('Profil spoje neexistuje.');
  if (next.replaces.some((e) => !d.routeEdges[e]))
    throw new CommandError('Nahrazovaný úsek trasy neexistuje.');
  const taken = new Set(work.runs.flatMap((r) => (r.id === next.id ? [] : r.replaces)));
  if (next.replaces.some((e) => taken.has(e)))
    throw new CommandError('Úsek trasy už nahrazuje jiná sestava.');
  if (before && before.use !== next.use && next.parts.length)
    throw new CommandError('Účel sestavy s díly změnit nejde.');
  const root = next.parts.find((x) => !x.on);
  if (root && next.startEnd) {
    const own = productOf(work, root.productId).ends[root.own]!;
    const why = pipeMisfit(next.startEnd, own);
    if (why) throw new CommandError(MISFIT[why]);
  }
  if (before) work.runs = work.runs.map((x) => (x.id === next.id ? next : x));
  else work.runs.push(next);
  keepLocked(d);
  return next.id;
}
const plainRun = (x: PipeRun) => JSON.parse(JSON.stringify(x)) as PipeRun;

export const removePipeRun = defineCommand<{ id: Id }>(
  'pipework.removeRun',
  (d, payload) => {
    const run = runOf(d, payload.id);
    open(run);
    if (run.parts.some((x) => x.locked)) throw new CommandError('Sestava má zamčené díly.');
    const work = workOf(d);
    work.runs = work.runs.filter((x) => x.id !== payload.id);
    for (const x of run.parts) dropSource(work, x.id);
    dropPassages(work);
  },
  z.strictObject({ id }),
);

/** Konec, na který se napojuje; bez partId začátek sestavy. */
export function pipeMateAt(
  a: Pick<PipeAssembly, 'run' | 'parts'>,
  on: { partId: Id; end: number } | null,
  elevationMm: number,
): PipeMate | null {
  if (on) {
    const x = a.parts.find((v) => v.part.id === on.partId);
    const e = x?.ends[on.end];
    if (!x || !e) return null;
    const laid =
      e.spec.joint === 'spigot' && x.product.dims.lengthKind === 'laid' && x.part.plainMm === null;
    return { at: e.at, dir: e.dir, up: e.up, spec: e.spec, laid };
  }
  const { start, startEnd } = a.run;
  return {
    ...pipeStartFrame(a.run),
    at: [start.x, start.y, elevationMm + start.zMm],
    spec: startEnd && { ...startEnd, depthMm: null },
    laid: false,
  };
}

const partInput = z.strictObject({
  productId: id,
  /** Vlastní konec; bez něj první vyhovující. */
  own: index.optional(),
  rollDeg: pipePartSchema.shape.rollDeg.optional(),
  /** Místo rollDeg strana, kam má mířit výstup, a jeho stoupání v %. */
  side: z.enum(['left', 'right', 'up', 'down']).optional(),
  risePct: z.number().min(-1000).max(1000).nullable().optional(),
  trimMm: pipePartSchema.shape.trimMm.optional(),
  plainMm: pipePartSchema.shape.plainMm.optional(),
  from: pipePartSchema.shape.from.optional(),
  origin: z.enum(['manual', 'auto']).optional(),
  note: pipePartSchema.shape.note.optional(),
  /** Konec tohoto dílu, na který naváže další v seznamu; bez něj první volný v ose. */
  exit: index.optional(),
});
export type PipePartInput = z.infer<typeof partInput>;

/** Konce kusu tak, jak ho sestava použije: kus bez hrdla má dva hladké. */
export const pipePartEnds = (x: PipeProduct, plainMm: number | null) =>
  pipeLocalEnds(x, { trimMm: 0, plainMm }).ends.map((e) => e.spec);
/** Který konec dílu se na daný konec hodí. */
export function pipeOwnEnd(
  x: PipeProduct,
  on: Pick<PipeEndSpec, 'joint' | 'profileId'> | null,
  from: PipeRun['from'],
  plainMm: number | null = null,
): number | null {
  const ends = pipePartEnds(x, plainMm);
  const fits = (e: PipeEndSpec) =>
    on ? !pipeMisfit(on, e) : e.joint === (from === 'outlet' ? 'spigot' : 'socket');
  const i = ends.findIndex(fits);
  return i >= 0 ? i : on ? null : 0;
}

/** Sestaví nový díl a ověří spoj, řez i natočení. */
function makePart(
  d: D,
  run: PipeRun,
  on: { partId: Id; end: number } | null,
  x: PipePartInput,
  nextId: () => Id,
): PipePart {
  const work = workOf(d);
  const product = productOf(work, x.productId);
  if (!product.uses.includes(run.use))
    throw new CommandError(`Výrobek ${product.name} není pro tento účel určený.`);
  const plainMm = x.plainMm ?? null;
  const project = plain(d);
  const a = computePipeAssemblies(project).find((v) => v.run.id === run.id)!;
  const mate = pipeMateAt(a, on, project.floors[run.floorId]!.elevationMm);
  if (!mate) throw new CommandError('Konec, na který díl navazuje, neexistuje.');
  const taken = on
    ? a.parts.find((v) => v.part.id === on.partId)!.ends[on.end]!.mate ||
      (a.parts.find((v) => v.part.id === on.partId)!.part.own === on.end && 'own')
    : run.parts.some((v) => !v.on);
  if (taken) throw new CommandError('Na tento konec už díl navazuje.');
  const own = x.own ?? pipeOwnEnd(product, mate.spec, run.from, plainMm);
  const spec = own === null ? undefined : pipePartEnds(product, plainMm)[own];
  if (own === null || !spec) {
    const any = pipePartEnds(product, plainMm);
    const why = mate.spec && any.every((e) => e.joint === mate.spec!.joint) ? 'joint' : 'profile';
    throw new CommandError(MISFIT[why]);
  }
  const why = mate.spec && pipeMisfit(mate.spec, spec);
  if (why) throw new CommandError(MISFIT[why]);
  let rollDeg = x.rollDeg ?? 0;
  if (x.side) {
    const exit = pipeTurnEnd(product, own);
    const roll =
      exit === null ? null : pipeRoll(product, own, exit, mate, x.side, x.risePct ?? null);
    if (roll === null)
      throw new CommandError('Natočením tohoto dílu na zadanou stranu a spád nedosáhnete.');
    rollDeg = roll;
  }
  const part: PipePart = {
    id: nextId(),
    productId: product.id,
    own,
    on,
    rollDeg,
    trimMm: x.trimMm ?? 0,
    plainMm,
    from: x.from ?? null,
    marks: [],
    origin: x.origin ?? 'manual',
    locked: false,
    note: x.note ?? '',
  };
  checkCut(work, run, part, product);
  return part;
}
/** Konec, kterým trasa z dílu pokračuje v ose; u kolena jeho druhý konec. */
export function pipeExit(product: PipeProduct, own: number): number | null {
  const ends = pipeLocalEnds(product).ends;
  if (ends.length < 2) return null;
  if (own < 2) return 1 - own;
  return 0;
}
/** Konec, kterým se natočením míří na stranu: u odbočky boční, jinak výstup. */
export const pipeTurnEnd = (product: PipeProduct, own: number): number | null =>
  product.ends.length > 2 && own !== 2 ? 2 : pipeExit(product, own);
function checkCut(work: Pipework, run: PipeRun, part: PipePart, product: PipeProduct) {
  const { trimMm, plainMm, from } = part;
  if ((trimMm || plainMm !== null) && !isPipeStick(product.family))
    throw new CommandError('Tvarovku zkrátit nejde.');
  if (trimMm && plainMm !== null)
    throw new CommandError('U kusu bez hrdla zadejte jen jeho délku.');
  if ((trimMm || plainMm !== null) && !product.ends.some((e) => e.cut))
    throw new CommandError(`Výrobek ${product.name} nemá konec, který se smí zkracovat.`);
  if (product.dims.lengthMm !== null && (plainMm ?? trimMm) >= product.dims.lengthMm)
    throw new CommandError('Řez je delší než trubka.');
  if (from && plainMm === null) throw new CommandError('Ze zbytku je jen kus bez hrdla.');
  if (from?.kind === 'part') {
    const source = work.runs.flatMap((r) => r.parts).find((x) => x.id === from.id);
    if (!source || source.productId !== part.productId || source.plainMm !== null)
      throw new CommandError('Kus bez hrdla musí být ze stejné zkrácené trubky.');
  }
  if (
    from?.kind === 'stock' &&
    work.stock.find((x) => x.id === from.id)?.productId !== part.productId
  )
    throw new CommandError('Zbytek na skladě neexistuje.');
  if (part.on === null && run.parts.some((x) => !x.on && x.id !== part.id))
    throw new CommandError('Sestava už začátek má.');
}

const addInput = z.strictObject({
  replaceEdges: pipeRunFields.replaces.min(1).optional(),
  runId: id,
  on: pipePartSchema.shape.on,
  parts: z.array(partInput).min(1).max(1000),
});
/** Přidá jeden nebo víc navazujících dílů jako jeden krok zpět. */
export const addPipeParts = defineCommand<z.infer<typeof addInput>>(
  'pipework.addParts',
  (d, { runId, on, parts, replaceEdges }, ctx) => {
    if (replaceEdges) {
      if (!on) throw new CommandError('Chybí konec pro pokračování trasy.');
      const { run, part } = partOf(d, on.partId);
      open(run, part);
      if (run.id !== runId || part.marks.some((m) => m.end === on.end))
        throw new CommandError('Pro pokračování vyberte volný konec stejné sestavy.');
      const replaces = [...run.replaces, ...replaceEdges];
      if (new Set(replaces).size !== replaces.length)
        throw new CommandError('Úsek už je součástí sestavy.');
      putRun(d, { id: runId, replaces }, () => ctx.ids.next());
    }
    putParts(d, runId, on, parts, ctx);
  },
  addInput,
);
function putParts(
  d: D,
  runId: Id,
  on: PipePart['on'],
  parts: PipePartInput[],
  ctx: { ids: { next: () => Id }; actor: string },
) {
  let at = on;
  open(runOf(d, runId));
  if (on) {
    const { part } = partOf(d, on.partId);
    // určení konce ruší až díl, který na něj naváže
    if (part.marks.some((m) => m.end === on.end))
      part.marks = part.marks.filter((m) => m.end !== on.end);
  }
  for (const [i, x] of parts.entries()) {
    const run = runOf(d, runId);
    if (i && !at) throw new CommandError('Za tento díl už nic navázat nejde.');
    const part = makePart(d, run, at, x, () => ctx.ids.next());
    run.parts.push(ctx.actor === 'automation' ? { ...part, origin: 'auto' } : part);
    const end = x.exit ?? pipeExit(productOf(workOf(d), part.productId), part.own);
    at = end === null ? null : { partId: part.id, end };
  }
  keepLocked(d);
}

const layInput = z.strictObject({
  run: runInput.omit({ id: true }),
  parts: z.array(partInput).min(1).max(1000),
});
/** Založí sestavu rovnou s díly, například z rozložené trasy; jeden krok zpět. */
export const layPipeRun = defineCommand<z.infer<typeof layInput>>(
  'pipework.layRun',
  (d, { run, parts }, ctx) =>
    putParts(
      d,
      putRun(d, run, () => ctx.ids.next()),
      null,
      parts,
      ctx,
    ),
  layInput,
);

const passageInput = z.strictObject({
  partId: id,
  kind: pipePassageSchema.shape.kind,
  stripId: id.nullable(),
  /** null potvrzení zruší. */
  solution: z.string().trim().min(1).max(500).nullable(),
  seal: pipePassageSchema.shape.seal.optional(),
  barrier: pipePassageSchema.shape.barrier.optional(),
  done: z.boolean().optional(),
});
/** Potvrdí, jak díl prochází pasem nebo deskou. Otvor, pouzdro ani výztuž tím nevznikne. */
export const savePipePassage = defineCommand<z.infer<typeof passageInput>>(
  'pipework.savePassage',
  (d, { solution, seal, barrier, done, ...where }, ctx) => {
    partOf(d, where.partId);
    if ((where.kind === 'strip') !== (where.stripId !== null))
      throw new CommandError('U prostupu pasem vyberte pas.');
    if (where.stripId && !d.foundation?.strips.some((x) => x.id === where.stripId))
      throw new CommandError('Pas neexistuje.');
    const work = workOf(d);
    const old = work.passages.find(
      (x) => x.partId === where.partId && x.kind === where.kind && x.stripId === where.stripId,
    );
    const rest = work.passages.filter((x) => x !== old);
    work.passages = solution
      ? [
          ...rest,
          {
            ...{ id: old?.id ?? ctx.ids.next(), ...where, solution },
            seal: seal ?? old?.seal ?? '',
            barrier: barrier ?? old?.barrier ?? '',
            done: done ?? false,
          },
        ]
      : rest;
  },
  passageInput,
);
/** Prostupy odebraných dílů. */
function dropPassages(work: Pipework) {
  const parts = new Set(work.runs.flatMap((r) => r.parts.map((x) => x.id)));
  if (work.passages.some((x) => !parts.has(x.partId)))
    work.passages = work.passages.filter((x) => parts.has(x.partId));
}

const setInput = z.strictObject({
  id,
  ...partInput.omit({ productId: true, exit: true }).shape,
  productId: id.optional(),
  locked: z.boolean().optional(),
});
/** Změní díl na místě: výrobek, natočení, délku, zámek. Navazující díly se posunou s ním. */
export const setPipePart = defineCommand<z.infer<typeof setInput>>(
  'pipework.setPart',
  (d, { id: partId, side, risePct, ...changes }) => {
    const { run, part } = partOf(d, partId);
    const onlyUnlock = changes.locked === false;
    open(run, onlyUnlock ? undefined : part);
    const work = workOf(d);
    const product = productOf(work, changes.productId ?? part.productId);
    if (!product.uses.includes(run.use))
      throw new CommandError(`Výrobek ${product.name} není pro tento účel určený.`);
    const next: PipePart = {
      ...(JSON.parse(JSON.stringify(part)) as PipePart),
      ...(Object.fromEntries(
        Object.entries(changes).filter(([, v]) => v !== undefined),
      ) as Partial<PipePart>),
    };
    const swapped = next.productId !== part.productId;
    if (swapped && changes.trimMm === undefined) next.trimMm = 0;
    const ends = pipePartEnds(product, next.plainMm);
    const project = plain(d);
    const a = computePipeAssemblies(project).find((v) => v.run.id === run.id)!;
    const mate = pipeMateAt(a, part.on, project.floors[run.floorId]!.elevationMm)!;
    if (
      swapped &&
      changes.own === undefined &&
      (!ends[next.own] || (mate.spec && pipeMisfit(mate.spec, ends[next.own]!)))
    ) {
      const own = pipeOwnEnd(product, mate.spec, run.from, next.plainMm);
      if (own === null) throw new CommandError(MISFIT.profile);
      next.own = own;
    }
    const own = ends[next.own];
    if (!own) throw new CommandError('Díl takový konec nemá.');
    const why = mate.spec && pipeMisfit(mate.spec, own);
    if (why) throw new CommandError(MISFIT[why]);
    for (const child of run.parts) {
      if (child.on?.partId !== part.id) continue;
      const e = child.on.end === next.own ? undefined : ends[child.on.end];
      const spec = pipePartEnds(productOf(work, child.productId), child.plainMm)[child.own]!;
      if (!e || pipeMisfit(e, spec))
        throw new CommandError('Na nový díl by nešlo napojit to, co na něj navazuje.');
    }
    if (side) {
      const exit = pipeTurnEnd(product, next.own);
      const roll =
        exit === null ? null : pipeRoll(product, next.own, exit, mate, side, risePct ?? null);
      if (roll === null)
        throw new CommandError('Natočením tohoto dílu na zadanou stranu a spád nedosáhnete.');
      next.rollDeg = roll;
    }
    next.marks = next.marks.filter((m) => m.end < ends.length && m.end !== next.own);
    checkCut(work, run, next, product);
    if (!pipePartSchema.safeParse(next).success)
      throw new CommandError('Zkontrolujte hodnoty dílu.');
    run.parts = run.parts.map((x) => (x.id === part.id ? next : x));
    if (next.plainMm !== null || next.trimMm === 0) dropSource(work, part.id);
    if (!onlyUnlock) keepLocked(d);
  },
  setInput,
);
/** Kusy uříznuté z trubky, která už zbytek nemá, zůstanou bez uvedeného původu. */
function dropSource(work: Pipework, partId: Id) {
  for (const r of work.runs)
    for (const x of r.parts) if (x.from?.kind === 'part' && x.from.id === partId) x.from = null;
}

const removeInput = z.strictObject({
  id,
  /** all = díl i vše za ním, join = další díl se napojí na předchozí. */
  rest: z.enum(['all', 'join']),
});
export const removePipePart = defineCommand<z.infer<typeof removeInput>>(
  'pipework.removePart',
  (d, { id: partId, rest }) => {
    const { run, part } = partOf(d, partId);
    open(run, part);
    const work = workOf(d);
    const gone = new Set<Id>([part.id]);
    const children = run.parts.filter((x) => x.on?.partId === part.id);
    if (rest === 'join') {
      if (children.length > 1)
        throw new CommandError('Za dílem je víc větví, odeberte nejdřív boční větev.');
      const [child] = children;
      if (child) {
        const project = plain(d);
        const a = computePipeAssemblies(project).find((v) => v.run.id === run.id)!;
        const mate = pipeMateAt(a, part.on, project.floors[run.floorId]!.elevationMm)!;
        const spec = pipePartEnds(productOf(work, child.productId), child.plainMm)[child.own]!;
        const why = mate.spec && pipeMisfit(mate.spec, spec);
        if (why) throw new CommandError(MISFIT[why]);
        child.on = part.on;
      }
    } else for (const x of gone) for (const v of run.parts) if (v.on?.partId === x) gone.add(v.id);
    if (run.parts.some((x) => gone.has(x.id) && x.locked))
      throw new CommandError('Za dílem je zamčený díl.');
    run.parts = run.parts.filter((x) => !gone.has(x.id));
    for (const x of gone) dropSource(work, x);
    dropPassages(work);
    keepLocked(d);
  },
  removeInput,
);

const markInput = z.strictObject({
  partId: id,
  end: index,
  /** null určení zruší. */
  state: z.enum(PIPE_END_STATES).nullable(),
  target: pipeTargetSchema.nullable().optional(),
  profileId: id.nullable().optional(),
});
/** Určí, co bude s volným koncem a kam má vést. */
export const markPipeEnd = defineCommand<z.infer<typeof markInput>>(
  'pipework.markEnd',
  (d, { partId, end, state, target = null, profileId = null }) => {
    const { run, part } = partOf(d, partId);
    open(run);
    const ends = pipePartEnds(productOf(workOf(d), part.productId), part.plainMm);
    if (
      !ends[end] ||
      end === part.own ||
      run.parts.some((x) => x.on?.partId === partId && x.on.end === end)
    )
      throw new CommandError('Tento konec volný není.');
    part.marks = part.marks.filter((m) => m.end !== end);
    if (!state) return;
    if (state === 'outlet')
      for (const x of run.parts) x.marks = x.marks.filter((m) => m.state !== 'outlet');
    part.marks.push(pipeEndMarkSchema.parse({ end, state, target, profileId }));
  },
  markInput,
);

const insertInput = z.strictObject({
  /** Trubka, do které se vkládá. */
  partId: id,
  productId: id,
  /** Vzdálenost osy tvarovky od začátku trubky. */
  atMm: z.number().min(0).max(100_000),
  rollDeg: pipePartSchema.shape.rollDeg.optional(),
  side: z.enum(['left', 'right', 'up', 'down']).optional(),
  risePct: z.number().min(-1000).max(1000).nullable().optional(),
  /** new = za tvarovkou nová zkrácená trubka, offcut = odříznutý zbytek a spojka. */
  rest: z.enum(['new', 'offcut']),
  couplingId: id.optional(),
});
/** Vloží tvarovku doprostřed trubky. Co je za trubkou, zůstane přesně na místě. */
export const insertPipePart = defineCommand<z.infer<typeof insertInput>>(
  'pipework.insertPart',
  (d, x, ctx) => {
    const { run, part } = partOf(d, x.partId);
    open(run, part);
    const work = workOf(d);
    const stick = productOf(work, part.productId);
    if (!isPipeStick(stick.family) || part.plainMm !== null)
      throw new CommandError('Vkládat jde jen do trubky s hrdlem.');
    const assembly = () => computePipeAssemblies(plain(d)).find((v) => v.run.id === run.id)!;
    const place = (partId: Id): PlacedPipe => assembly().parts.find((v) => v.part.id === partId)!;
    const before = place(part.id);
    const exit = pipeExit(stick, part.own)!;
    const [start, tail] = [before.ends[part.own]!, before.ends[exit]!];
    const child = run.parts.find((v) => v.on?.partId === part.id && v.on.end === exit);
    const goal = child ? place(child.id).ends[child.own]!.at : tail.at;
    const along = (v: readonly number[]) =>
      v.reduce((s, c, i) => s + (c - start.at[i]!) * -start.dir[i]!, 0);
    const oldTrim = part.trimMm;
    part.trimMm = 0;
    if (child) child.on = null;
    const others = run.parts.filter((v) => v !== child);
    run.parts = others;
    const fitting = productOf(work, x.productId);
    const own = pipeOwnEnd(fitting, tail.spec, run.from);
    if (own === null) throw new CommandError(MISFIT.profile);
    const next = pipeExit(fitting, own);
    if (next === null) throw new CommandError('Za tento díl už nic navázat nejde.');
    const push = (on: { partId: Id; end: number }, input: PipePartInput) => {
      const made = makePart(d, runOf(d, run.id), on, input, () => ctx.ids.next());
      runOf(d, run.id).parts.push(made);
      return made;
    };
    const f = push(
      { partId: part.id, end: exit },
      {
        productId: fitting.id,
        own,
        rollDeg: x.rollDeg,
        side: x.side,
        risePct: x.risePct,
      },
    );
    // střed tvarovky má být v zadané vzdálenosti: o přebytek se trubka zkrátí
    const face = place(f.id).ends[own]!;
    const reach = Math.hypot(...pipeLocalEnds(fitting).ends[own]!.at);
    const axis =
      along(face.at) + (['branch', 'double', 'elbow'].includes(fitting.family) ? reach : 0);
    part.trimMm = axis - x.atMm;
    if (part.trimMm < -1e-6 || part.trimMm >= (stick.dims.lengthMm ?? 0))
      throw new CommandError('V tomto místě se tvarovka do trubky nevejde.');
    part.trimMm = Math.max(0, part.trimMm);
    checkCut(work, run, part, stick);
    // zbytek trasy doplní trubka zkrácená tak, aby další díl zůstal na místě
    let lastEnd = { partId: f.id, end: next };
    const spec = pipePartEnds(fitting, null)[next]!;
    const childSpec =
      child && pipePartEnds(productOf(work, child.productId), child.plainMm)[child.own]!;
    let bit: PipePart;
    if (x.rest === 'new') {
      const end = pipeOwnEnd(stick, spec, run.from);
      if (end === null) throw new CommandError(MISFIT.joint);
      bit = push(lastEnd, { productId: stick.id, own: end });
      lastEnd = { partId: bit.id, end: pipeExit(stick, end)! };
    } else {
      const coupling = x.couplingId && productOf(work, x.couplingId);
      if (!coupling) throw new CommandError('Vyberte spojku pro zbytek trubky.');
      const long = Math.max(1, part.trimMm - oldTrim - work.cut.kerfMm);
      const piece = {
        productId: stick.id,
        plainMm: long,
        from: { kind: 'part' as const, id: part.id },
      };
      if (spec.joint === 'socket') {
        bit = push(lastEnd, piece);
        const c = push({ partId: bit.id, end: 1 }, { productId: coupling.id });
        lastEnd = { partId: c.id, end: pipeExit(coupling, c.own)! };
      } else {
        const c = push(lastEnd, { productId: coupling.id });
        bit = push({ partId: c.id, end: pipeExit(coupling, c.own)! }, piece);
        lastEnd = { partId: bit.id, end: 1 };
      }
    }
    const holder = place(lastEnd.partId).ends[lastEnd.end]!;
    if (childSpec && pipeMisfit(holder.spec, childSpec)) throw new CommandError(MISFIT.joint);
    if (child) {
      child.on = lastEnd;
      runOf(d, run.id).parts.push(child);
    }
    const over =
      along(
        child ? place(child.id).ends[child.own]!.at : place(lastEnd.partId).ends[lastEnd.end]!.at,
      ) - along(goal);
    if (over < -1e-6)
      throw new CommandError(
        `Za tvarovkou chybí ${Math.ceil(-over)} mm. Zvolte jiné místo nebo novou trubku.`,
      );
    const made = runOf(d, run.id).parts.find((v) => v.id === bit.id)!;
    if (made.plainMm === null) made.trimMm = over;
    else made.plainMm -= over;
    if ((made.plainMm ?? 1) <= 0 || made.trimMm >= (stick.dims.lengthMm ?? 0))
      throw new CommandError('Za tvarovkou nezbývá místo pro další kus trubky.');
    keepLocked(d);
  },
  insertInput,
);

export interface PipeProductImpact {
  /** Kolik dílů výrobek používají. */
  parts: number;
  /** Největší posun některého konce, mm. */
  shiftMm: number;
  /** O kolik přibude nálezů. */
  issues: number;
  /** Značka zamčeného dílu, který by se posunul; změnu pak uložit nejde. */
  blocked: string | null;
}
/** Co úprava výrobku udělá se sestavami, ještě před uložením. */
export function pipeProductImpact(p: Project, input: PipeProductInput): PipeProductImpact {
  const none = { parts: 0, shiftMm: 0, issues: 0, blocked: null };
  const work = p.pipework;
  if (!work || !input.id) return none;
  const next = pipeProductFrom(work, input, () => input.id!);
  const products = work.products.map((x) => (x.id === next.id ? next : x));
  const before = pipeAssemblies(p);
  const after = computePipeAssemblies({ ...p, pipework: { ...work, products } });
  const old = new Map(before.flatMap((a) => a.parts).map((x) => [x.part.id, x]));
  let shiftMm = 0;
  for (const x of after.flatMap((a) => a.parts))
    for (const [i, e] of x.ends.entries()) {
      const was = old.get(x.part.id)?.ends[i];
      if (was) shiftMm = Math.max(shiftMm, Math.hypot(...e.at.map((v, k) => v - was.at[k]!)));
    }
  const count = (list: PipeAssembly[]) => list.reduce((s, a) => s + a.issues.length, 0);
  return {
    parts: before.flatMap((a) => a.parts).filter((x) => x.product.id === next.id).length,
    shiftMm,
    issues: count(after) - count(before),
    blocked: movedLockedPipe(before, after)?.mark ?? null,
  };
}
export type { PipeTurn };

export interface PipePreview {
  assembly: PipeAssembly;
  /** Nově přidané díly tak, jak by ležely. */
  added: PlacedPipe[];
}
/** Kam by nové díly dopadly; projekt nemění. Nepoužitelný výběr vrací důvod. */
export function previewPipeParts(
  p: Project,
  x: { runId: Id; on: PipePart['on']; parts: PipePartInput[] },
): PipePreview | { error: string } {
  const before = new Set(p.pipework?.runs.flatMap((r) => r.parts.map((v) => v.id)));
  try {
    const ctx = { ids: createSeededIdGenerator(1), actor: 'user' as const };
    const next = execute(p, addPipeParts(x), ctx).state;
    const assembly = computePipeAssemblies(next).find((a) => a.run.id === x.runId)!;
    return { assembly, added: assembly.parts.filter((v) => !before.has(v.part.id)) };
  } catch (e) {
    if (e instanceof CommandError) return { error: e.message };
    throw e;
  }
}

/** Výběr výrobků v editoru i v MCP. Shoda DN slouží jen k hledání, spoj určuje profil a protikus. */
export function pipeChoices(
  p: Project,
  a: PipeAssembly | undefined,
  on: { partId: string; end: number } | null,
  filter: {
    search?: string | undefined;
    maker?: string | undefined;
    profileId?: string | undefined;
    compatibleOnly?: boolean | undefined;
  } = {},
) {
  const work = p.pipework;
  const tip = on && a?.ends.find((e) => e.partId === on.partId && e.end === on.end);
  if (on && !tip) throw new Error('Zvolený konec v sestavě neexistuje nebo je obsazený.');
  if (filter.compatibleOnly && !a) throw new Error('Pro kontrolu spojení zadejte runId sestavy.');
  const mate =
    a && (tip || !a.parts.length)
      ? pipeMateAt(a, tip ?? null, p.floors[a.run.floorId]!.elevationMm)
      : null;
  const profiles = new Map(work?.profiles.map((x) => [x.id, x]));
  const norm = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/(\d),(?=\d)/g, '$1.')
      .replace(/\bdn\s+(?=\d)/g, 'dn');
  const words = norm(filter.search ?? '')
    .split(/\s+/)
    .filter(Boolean);
  return (work?.products ?? []).flatMap((product) => {
    if (a && !product.uses.includes(a.run.use)) return [];
    if (filter.maker && product.maker !== filter.maker) return [];
    if (filter.profileId && !product.ends.some((e) => e.profileId === filter.profileId)) return [];
    const labels = product.ends.map((e) => profiles.get(e.profileId));
    const terms = norm(
      [
        product.name,
        product.maker,
        product.code,
        product.material,
        product.dims.angleDeg,
        product.dims.lengthMm,
        ...labels.flatMap((x) => [x?.name, x?.dn, x?.dn && 'DN' + x.dn, x?.odMm]),
      ].join(' '),
    );
    if (!words.every((w) => terms.includes(w))) return [];
    const own = a && mate ? pipeOwnEnd(product, mate.spec, a.run.from) : null;
    const reason = !a
      ? null
      : !mate
        ? 'selectEnd'
        : own !== null
          ? null
          : product.ends.some((e) => e.profileId === mate.spec?.profileId)
            ? 'joint'
            : 'profile';
    if (filter.compatibleOnly && reason) return [];
    return [{ product, own, reason, profiles: labels.map((x) => x?.name ?? '?') }];
  });
}
