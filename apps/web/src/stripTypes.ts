import { catalogItemSchema, DEFAULT_CATALOG_CZ } from '@ed/catalog';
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
export { stripSettings } from '@ed/electrical';
export async function readStrip(url: string) {
  const res = await fetch('/api/strip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!res.ok)
    throw Error('E-shop se nepodařilo načíst. Ověřte odkaz HTTPS nebo vyplňte údaje ručně.');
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
