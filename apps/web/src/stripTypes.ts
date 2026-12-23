import { catalogItemSchema, DEFAULT_CATALOG_CZ, type CatalogItem } from '@ed/catalog';
import type { z } from 'zod';
import { stripInput } from './mcpFeatures';
export function stripItem(code: string, input: z.infer<typeof stripInput>) {
  const { name, voltage, priceCzk, url, profile } = stripInput.parse(input);
  const base = DEFAULT_CATALOG_CZ.items.find(
    (i) => i.code === 'GEN-LED' + voltage + (profile.cool ? '-CCT' : '-1'),
  )!;
  return catalogItemSchema.parse({
    ...base,
    code,
    name,
    priceCzk,
    datasheetUrl: url ?? null,
    stripProfile: profile,
  });
}
export function stripSettings(item: CatalogItem, lengthM: number) {
  const { watts, lumens, cool } = item.stripProfile!;
  const w = watts + (cool?.watts ?? 0),
    lm = lumens + (cool?.lumens ?? 0);
  return {
    led: { lengthM, wattsPerM: w, ...(cool ? { colorWattsPerM: [watts, cool.watts] } : {}) },
    light: { watts: w, lumens: lm, beamDeg: 120, ...(cool ? { warmShare: lumens / lm } : {}) },
  };
}
export async function readStrip(url: string) {
  const res = await fetch('/api/strip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw Error('E-shop se nepodařilo načíst. Ověř odkaz HTTPS nebo vyplň údaje ručně.');
  return (await res.json()) as {
    name?: string;
    voltage?: number;
    cct?: boolean;
    watts?: number;
    lumens?: number;
    totalWatts?: number;
    totalLumens?: number;
    coolWatts?: number;
    coolLumens?: number;
    priceCzk?: number;
  };
}
