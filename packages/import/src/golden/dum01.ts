import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Soukromý výkres domu (fixtures/dum-01, mimo git). Bez něj se golden testy přeskočí. */
export const DUM01_FLOORPLAN = fileURLToPath(
  new URL('../../../../fixtures/dum-01/d.1_04_pudorys.pdf', import.meta.url),
);
export const hasDum01 = existsSync(DUM01_FLOORPLAN);
export const readDum01 = () => new Uint8Array(readFileSync(DUM01_FLOORPLAN));

const dum01 = (name: string) =>
  fileURLToPath(new URL(`../../../../fixtures/dum-01/${name}`, import.meta.url));
const expected = (name: string) =>
  fileURLToPath(new URL(`../../../../fixtures/dum-01-expected/${name}`, import.meta.url));
/** Výkres z fixtures/dum-01 (mimo git); `null`, když chybí. */
export const readDum01File = (name: string): Uint8Array | null =>
  existsSync(dum01(name)) ? new Uint8Array(readFileSync(dum01(name))) : null;
export const readExpected = <T>(name: string): T =>
  JSON.parse(readFileSync(expected(name), 'utf8')) as T;
