import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Soukromý výkres domu (fixtures/dum-01, mimo git). Bez něj se golden testy přeskočí. */
export const DUM01_FLOORPLAN = fileURLToPath(
  new URL('../../../../fixtures/dum-01/d.1_04_pudorys.pdf', import.meta.url),
);
export const hasDum01 = existsSync(DUM01_FLOORPLAN);
export const readDum01 = () => new Uint8Array(readFileSync(DUM01_FLOORPLAN));
