import { z } from 'zod';
import { CommandError, defineCommand } from './command';

/**
 * Model z cizího IFC jako podklad ve 3D. Slouží jen k prohlížení: výpočty, kolize ani výkazy ho
 * neberou. Síť trojúhelníků je v příloze `assetId`, v projektu jen její umístění.
 */
const far = z.number().min(-1e10).max(1e10);
export const ifcModelSchema = z.strictObject({
  name: z.string().trim().min(1).max(300),
  assetId: z.string().min(1).max(400),
  /** Posun souřadnic souboru do souřadnic projektu, mm (y dolů, z nahoru). */
  xMm: far,
  yMm: far,
  zMm: far,
  /** Natočení kolem počátku souboru před posunem, stupně ve směru projektu. */
  rotationDeg: z.number().min(-360).max(360),
});
export type IfcModel = z.infer<typeof ifcModelSchema>;

/** Vloží model, nebo nahradí dosavadní. */
export const setIfcModel = defineCommand<IfcModel>(
  'ifcModel.set',
  (d, model) => {
    d.ifcModel = model;
  },
  ifcModelSchema,
);

const placeInput = ifcModelSchema.omit({ name: true, assetId: true }).partial();
export const placeIfcModel = defineCommand<z.infer<typeof placeInput>>(
  'ifcModel.place',
  (d, changes) => {
    if (!d.ifcModel) throw new CommandError('Projekt nemá vložený model IFC.');
    Object.assign(
      d.ifcModel,
      Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
    );
  },
  placeInput,
);

export const removeIfcModel = defineCommand<Record<string, never>>(
  'ifcModel.remove',
  (d) => {
    delete d.ifcModel;
  },
  z.strictObject({}),
);
