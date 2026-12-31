import { DASHED_STROKES, FLOOR_TRADES, PIPE_ORDER, SYMBOL_IDS } from '@ed/electrical';
import { VECTOR_STROKES } from '@ed/io';
import { LV_SYMBOL_IDS } from '@ed/lowvoltage';
import { expect, it } from 'vitest';
import i18n from './i18n';

it('DXF čárkuje přesně ty čáry, které čárkuje SVG a PDF', () => {
  const dashed = Object.entries(VECTOR_STROKES).flatMap(([k, v]) => (v.dash ? [k] : []));
  expect([...DASHED_STROKES].sort()).toEqual(dashed.sort());
});

it('každý obsah výkresu a druh potrubí má český text', () => {
  for (const x of FLOOR_TRADES)
    for (const key of ['title', 'trade', 'tradeSuffix'])
      expect(i18n.exists(`floorDrawing.${key}.${x}`), x).toBe(true);
});

it('legenda zná každou značku a každé potrubí', () => {
  const keys = [
    ...[...SYMBOL_IDS, ...LV_SYMBOL_IDS].map((x) => `symbol.${x}`),
    ...PIPE_ORDER.flatMap((x) => [`pipe.${x}`, `pipeLegend.${x}`]),
  ];
  expect(keys.filter((x) => !i18n.exists(`floorDrawing.${x}`))).toEqual([]);
});
