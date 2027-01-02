import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import type { Project } from './model';

/**
 * Knihovna 3D modelů stavby. Geometrie leží v přílohách jednou podle obsahu, vybavení na ni jen
 * odkazuje. Jednotky, osa nahoru a natočení jsou oprava exportu, soubor se jimi nemění.
 */
const key = z.string().min(1).max(80);
const size = z.number().positive().max(1e6);
const coord = z.number().min(-1e7).max(1e7);
const point = z.strictObject({ x: coord, y: coord });
export const MODEL_PREFIX = 'models/';
export const visualModelSchema = z.strictObject({
  id: key,
  name: z.string().trim().min(1).max(200),
  assetId: z.string().regex(/^models\/[0-9a-f]{64}\.glb$/, 'Neplatný model'),
  source: z.string().max(500),
  licence: z.string().max(200),
  /** false = licence nedovoluje předat soubor dál; zůstane jen v osobní knihovně. */
  shareable: z.boolean(),
  /** Kolik mm je jedna jednotka souboru; podle normy glTF metr. */
  mmPerUnit: z.number().positive().max(1e5),
  up: z.enum(['y', 'z']),
  /** Čtvrtotáčky ve směru hodin, aby byl předek modelu dole v půdorysu. */
  turns: z.number().int().min(0).max(3),
  /** Obálka po opravě jednotek a natočení. */
  widthMm: size,
  depthMm: size,
  heightMm: size,
  /** Levý zadní spodní roh obálky vůči počátku souboru, mm (x doprava, y dopředu, z nahoru). */
  cornerMm: z.strictObject({ x: coord, y: coord, z: coord }),
  /** Bod vložení od stejného rohu. */
  anchorMm: z.strictObject({ x: coord, y: coord, z: coord }),
  /** Konvexní obrys v půdorysu od rohu obálky; zpřesňuje kontrolu průniků. */
  outline: z.array(point).min(3).max(64),
  triangles: z.number().int().positive(),
  /** Přílohy, které chyběly při nahrání. */
  missing: z.array(z.string().max(200)).max(200),
});
export type VisualModel = z.infer<typeof visualModelSchema>;

export const modelUsers = (p: Pick<Project, 'equipment'>, modelId: string) =>
  Object.values(p.equipment).filter((e) => e.modelId === modelId);

/** Uloží model. Výměna nechá prvkům ID i bod vložení a převezme nové rozměry. */
export const saveVisualModel = defineCommand<VisualModel>(
  'visual.saveModel',
  (d, model, ctx) => {
    const visual = (d.visual ??= { materials: [], surfaces: [] });
    const list = (visual.models ??= []);
    const i = list.findIndex((m) => m.id === model.id);
    const old = list[i];
    if (i < 0) list.push(model);
    else list[i] = model;
    if (!old) return;
    for (const e of Object.values(d.equipment)) {
      if (e.modelId !== model.id) continue;
      const side = (e.turns ?? 0) % 2;
      const [w, h] = side ? [e.heightMm, e.widthMm] : [e.widthMm, e.heightMm];
      // rozměr upravený ručně je rozhodnutí uživatele a zůstane
      if (Math.abs(w - old.widthMm) > 0.5 || Math.abs(h - old.depthMm) > 0.5) continue;
      if (e.locked || ctx.actor !== 'user')
        if (w !== model.widthMm || h !== model.depthMm)
          throw new CommandError('Model používá zamčené vybavení. Nejdřív ho odemkněte.');
      const a = anchorInBox(old, e);
      const b = anchorInBox(model, e);
      [e.widthMm, e.heightMm] = side
        ? [model.depthMm, model.widthMm]
        : [model.widthMm, model.depthMm];
      e.x += a.x - b.x;
      e.y += a.y - b.y;
      if (e.elevationMm !== undefined) e.elevationMm = (e.baseMm ?? 0) + model.heightMm;
    }
  },
  visualModelSchema,
);
/** Bod vložení od levého horního rohu natočeného obdélníku v půdorysu. */
export function anchorInBox(
  m: Pick<VisualModel, 'widthMm' | 'depthMm' | 'anchorMm'>,
  e: { turns?: number; mirrored?: true },
) {
  const x = e.mirrored ? m.widthMm - m.anchorMm.x : m.anchorMm.x;
  const { y } = m.anchorMm;
  const turns = (e.turns ?? 0) % 4;
  if (turns === 1) return { x: m.depthMm - y, y: x };
  if (turns === 2) return { x: m.widthMm - x, y: m.depthMm - y };
  if (turns === 3) return { x: y, y: m.widthMm - x };
  return { x, y };
}
/** Prázdné nastavení se v souboru nedrží. */
export function tidyVisual(d: Project) {
  const v = d.visual;
  if (!v) return;
  if (!v.views?.length) delete v.views;
  if (!v.sunPairs?.length) delete v.sunPairs;
  if (!v.models?.length) delete v.models;
  if (!v.presentation && Object.values(v).every((x) => !(x as unknown[] | undefined)?.length))
    delete d.visual;
}
export const removeVisualModel = defineCommand<{ id: string }>(
  'visual.removeModel',
  (d, { id }) => {
    const list = d.visual?.models;
    if (!list?.some((m) => m.id === id)) throw new CommandError('Model v projektu není.');
    for (const e of Object.values(d.equipment)) {
      if (e.modelId !== id) continue;
      if (e.locked) throw new CommandError('Model používá zamčené vybavení. Nejdřív ho odemkněte.');
      delete e.modelId;
    }
    const v = d.visual!;
    v.models = list.filter((m) => m.id !== id);
    tidyVisual(d);
  },
  z.strictObject({ id: key }),
);
/** Přílohy modelů; `shareable` vynechá ty, které licence nedovoluje předat. */
export const modelAssetIds = (p: Pick<Project, 'visual'>, shareable = false) =>
  (p.visual?.models ?? []).flatMap((m) => (shareable && !m.shareable ? [] : [m.assetId]));
/** Modely, které se do předávaného souboru nepřibalí. */
export const restrictedModels = (p: Pick<Project, 'visual'>) => {
  const open = new Set(modelAssetIds(p, true));
  return (p.visual?.models ?? []).filter((m) => !m.shareable && !open.has(m.assetId));
};
