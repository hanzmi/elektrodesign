import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import type { FinishSlot, RoomFinish } from './model';

const name = z.string().trim().min(1).max(120);
const mm = z.number().positive().max(100_000);
const reveal = z.number().positive().max(2000);
const names = {
  floor: name,
  skirting: name,
  wallBase: name,
  tile: name,
  wallPaint: name,
  ceilingBase: name,
  ceilingPaint: name,
} satisfies Record<FinishSlot, typeof name>;
const shape = z.strictObject({ ...names, tileHeightMm: mm, tileLengthMm: mm, revealMm: reveal });
export const roomFinishSchema = shape.partial();

type Changes = { [K in keyof RoomFinish]?: RoomFinish[K] | null | undefined };
const input = z.strictObject({
  ids: z
    .array(z.string().refine((v): v is Id => isId(v), 'Neplatné ID'))
    .min(1)
    .max(2000),
  /** Jen změněná pole; null pole smaže. */
  finish: z.strictObject(
    Object.fromEntries(
      Object.entries(shape.shape).map(([k, s]) => [k, s.nullable().optional()]),
    ) as { [K in keyof typeof shape.shape]: z.ZodOptional<z.ZodNullable<(typeof shape.shape)[K]>> },
  ),
});

/** Nastaví povrchy více místnostem jedním krokem. */
export const setRoomFinish = defineCommand<{ ids: Id[]; finish: Changes }>(
  'finish.set',
  (draft, payload, ctx) => {
    const parsed = input.safeParse(payload);
    if (!parsed.success) throw new CommandError('Zkontrolujte názvy a rozměry povrchů.');
    for (const id of parsed.data.ids) {
      const room = draft.rooms[id];
      if (!room) throw new CommandError(`Místnost ${id} neexistuje.`);
      if (room.locked && ctx.actor !== 'user') throw new CommandError('Místnost je zamčená.');
      const next = Object.fromEntries(
        Object.entries({ ...room.finish, ...parsed.data.finish }).filter(([, v]) => v != null),
      ) as RoomFinish;
      if (Object.keys(next).length) room.finish = next;
      else delete room.finish;
    }
  },
  input,
);
