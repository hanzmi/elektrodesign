import { CommandError, type Id, type Passage, defineCommand, isId } from '@ed/core';
import { z } from 'zod';

type PassageData = Pick<
  Passage,
  'name' | 'floorId' | 'x' | 'y' | 'zMm' | 'shape' | 'widthMm' | 'heightMm'
>;
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const DATA = ['floorId', 'x', 'y', 'zMm', 'shape', 'widthMm', 'heightMm'] as const;

/** Navržený prostup. Změna polohy nebo rozměru zruší dřívější schválení. */
export const savePassage = defineCommand<PassageData & { id?: Id | undefined }>(
  'passage.save',
  (d, p, ctx) => {
    const old = p.id ? d.passages[p.id] : undefined;
    if (p.id && !old) throw new CommandError(`Prostup ${p.id} neexistuje.`);
    if (old?.locked) throw new CommandError('Prostup je zamčený.');
    if (
      !d.floors[p.floorId] ||
      ![p.x, p.y, p.zMm ?? 0, p.widthMm, p.heightMm].every(Number.isFinite) ||
      p.widthMm <= 0 ||
      p.heightMm <= 0 ||
      (p.shape === 'round' && p.widthMm !== p.heightMm)
    )
      throw new CommandError('Zkontrolujte podlaží, polohu a kladné rozměry prostupu.');
    const id = p.id ?? ctx.ids.next();
    const same = old && DATA.every((k) => old[k] === p[k]);
    d.passages[id] = {
      ...p,
      id,
      name: p.name.trim(),
      origin: ctx.actor === 'automation' ? 'auto' : 'manual',
      locked: false,
      approval: same ? old.approval : null,
    };
  },
  z.strictObject({
    id: id.optional(),
    name: z.string(),
    floorId: id,
    x: z.number(),
    y: z.number(),
    zMm: z.number().nullable(),
    shape: z.enum(['round', 'rect']),
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
  }),
);

/** Schválení prostupu, například statikem. Null schválení zruší. */
export const approvePassage = defineCommand<{ id: Id; approval: Passage['approval'] }>(
  'passage.approve',
  (d, { id, approval }, ctx) => {
    const passage = d.passages[id];
    if (!passage) throw new CommandError(`Prostup ${id} neexistuje.`);
    if (ctx.actor !== 'user') throw new CommandError('Prostup schvaluje jen uživatel.');
    if (passage.locked) throw new CommandError('Prostup je zamčený.');
    if (approval && (!approval.by.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(approval.on)))
      throw new CommandError('Doplňte, kdo a kdy prostup schválil.');
    passage.approval = approval && { by: approval.by.trim(), on: approval.on };
  },
  z.strictObject({
    id,
    approval: z.strictObject({ by: z.string().trim().min(1), on: z.iso.date() }).nullable(),
  }),
);

export const removePassage = defineCommand<{ id: Id }>(
  'passage.remove',
  (d, { id }) => {
    if (!d.passages[id] || d.passages[id].locked) throw new CommandError('Prostup nelze odebrat.');
    delete d.passages[id];
  },
  z.strictObject({ id }),
);
