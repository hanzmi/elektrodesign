import {
  type FormBlockType,
  type Id,
  CommandError,
  blockTypeSchema,
  blockWallSchema,
  defineCommand,
  draftState,
  isId,
} from '@ed/core';
import { z } from 'zod';
import { foundationTakeoff } from './foundation';

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const input = z.strictObject({
  id,
  /** Výška litého pasu pod tvárnicemi. */
  castMm: z.number().positive().max(10_000),
  /** Šířka tvárnice; chybí = šířka pasu. */
  blockWidthMm: z.number().positive().max(10_000).optional(),
});

/**
 * Upřesní pas zadaný původně jen jako tvárnice: pod nimi vznikne litý pas a tvárnice zůstanou na
 * svém místě jako ztracené bednění s kladečským plánem. Nic se nepočítá dvakrát.
 */
export const refineFoundationStrip = defineCommand<z.infer<typeof input>>(
  'foundation.refineStrip',
  (draft, { id: stripId, castMm, blockWidthMm }, ctx) => {
    const f = draft.foundation;
    const strip = f?.strips.find((s) => s.id === stripId);
    if (!f || !strip) throw new CommandError('Základový pas neexistuje.');
    const { blocks } = strip;
    if (!blocks) throw new CommandError('Pas není zadaný jako tvárnice, není co upřesnit.');
    const t = foundationTakeoff(draftState(draft)).strips.find((x) => x.strip.id === stripId)!;
    if (!t.runs.length) throw new CommandError('Pas nemá žádný úsek.');
    const rowsOf = (heightMm: number) => Math.ceil(heightMm / blocks.heightMm - 1e-6);
    const typeFields = {
      ...{ name: blocks.name, maker: '', code: '' },
      heightMm: blocks.heightMm,
      widthMm: blockWidthMm ?? strip.widthMm,
      ...{ bedJointMm: 0, headJointMm: 0, beddingMm: 0 },
      pieces: [
        {
          kind: 'normal' as const,
          ...{ code: '', lengthMm: blocks.lengthMm, cavities: null, groovesL: null },
          fill: blocks.concreteM3,
          ...{ perPallet: null, stock: 0 },
        },
      ],
      fill:
        blocks.concreteM3 === null
          ? null
          : {
              method: 'm3PerPiece' as const,
              ...{ perM2: null, cuts: [], byLength: false },
              note: 'Převzato z původního zadání pasu.',
            },
      laying: { cuts: null, cutAtMm: [], minCutMm: null, kerfMm: null, bondMm: null },
      ...{ maxPourMm: null, source: '', date: '' },
    };
    const same = (x: FormBlockType) =>
      JSON.stringify(blockTypeSchema.parse({ ...x, id: stripId })) ===
      JSON.stringify(blockTypeSchema.parse({ ...typeFields, id: stripId }));
    const old = draftState(draft).foundation!.blockTypes.find(same);
    const typeId = old?.id ?? ctx.ids.next();
    if (!old) f.blockTypes.push({ id: typeId, ...typeFields });
    for (const run of new Map(t.runs.map((r) => [r.id, r])).values()) {
      const used = f.blockWalls.some(
        ({ place }) =>
          place.kind === 'strip' && place.stripId === stripId && place.runId === run.id,
      );
      if (used) throw new CommandError('Na pasu už podrobné ztracené bednění je.');
      f.blockWalls.push(
        blockWallSchema.parse({
          ...{ id: ctx.ids.next(), typeId, rows: rowsOf(run.heightMm) },
          place: { kind: 'strip', stripId, runId: run.id },
          ...{ align: 'axis', offsetMm: 0, startExtMm: 0, endExtMm: 0, targetMm: null },
          ...{ concrete: strip.concrete, stage: run.stage, startJoin: 'bond', endJoin: 'bond' },
          ...{ openings: [], starts: [], fixed: [], rowStages: [], fillFixes: [] },
          rebarKgPerM: null,
        }),
      );
    }
    const topMm = t.topMm - rowsOf(strip.heightMm) * blocks.heightMm;
    for (const s of strip.segments) {
      const own = (s.topMm ?? t.topMm) - rowsOf(s.heightMm ?? strip.heightMm) * blocks.heightMm;
      s.topMm = own === topMm ? null : own;
      s.heightMm = null;
    }
    Object.assign(strip, { blocks: null, topMm, heightMm: castMm });
  },
  input,
);
