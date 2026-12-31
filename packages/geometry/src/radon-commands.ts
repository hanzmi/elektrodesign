import {
  CommandError,
  type Id,
  type RadonRecord,
  defineCommand,
  emptyRadon,
  isId,
  radonRecordFields,
  radonRecordSchema,
} from '@ed/core';
import { current } from 'immer';
import { z } from 'zod';
import { radonBasis } from './radon';

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const input = z.strictObject({
  id: id.optional(),
  ...z.strictObject(radonRecordFields).partial().shape,
  /** true = doklad po změně provedení znovu ověřený a platí pro dnešní stav. */
  reviewed: z.boolean().optional(),
});
/** Zapíše doklad ke skutečnému provedení. Pozdější změna dotčených dílů ho označí k prověření. */
export const saveRadonRecord = defineCommand<z.infer<typeof input>>(
  'radon.saveRecord',
  (d, { id: old, reviewed, ...changes }, ctx) => {
    const r = (d.radon ??= emptyRadon());
    const before = r.records.find((x) => x.id === old);
    if (old && !before) throw new CommandError('Doklad neexistuje.');
    const partId = changes.partId === undefined ? (before?.partId ?? null) : changes.partId;
    if (
      partId &&
      partId !== before?.partId &&
      !d.pipework?.runs.some((x) => x.use === 'radon' && x.parts.some((v) => v.id === partId))
    )
      throw new CommandError('Díl odvětrání neexistuje.');
    const photos = new Set((d.diary ?? []).flatMap((e) => e.photos));
    if (changes.photos?.some((x) => !photos.has(x)))
      throw new CommandError('Fotka ve stavebním deníku není.');
    const fresh = !before || reviewed || partId !== before.partId;
    const parsed = radonRecordSchema.safeParse({
      ...{ person: '', value: null, unit: '', note: '', photos: [] },
      ...before,
      ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      partId,
      id: old ?? ctx.ids.next(),
      basis: fresh ? radonBasis(current(d), partId) : before.basis,
    });
    if (!parsed.success) throw new CommandError('Zadejte druh dokladu a datum.');
    const next: RadonRecord = parsed.data;
    if (next.value !== null && !next.unit)
      throw new CommandError('K naměřené hodnotě zadejte jednotku.');
    if (before) r.records = r.records.map((x) => (x.id === next.id ? next : x));
    else r.records.push(next);
  },
  input,
);
