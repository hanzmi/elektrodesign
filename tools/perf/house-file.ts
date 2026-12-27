/** Uloží měřicí dům jako .edc: `tsx tools/perf/house-file.ts limit cesta.edc`. */
import { writeFileSync } from 'node:fs';
import { saveEdc } from '../../packages/io/src/index';
import { SIZES, largeHouse } from './large-house';

const [size, file] = process.argv.slice(2);
if (!size || !Object.hasOwn(SIZES, size) || !file)
  throw new Error(`Použití: house-file.ts <${Object.keys(SIZES).join('|')}> <soubor.edc>`);
writeFileSync(file, saveEdc(largeHouse(SIZES[size as keyof typeof SIZES])));
