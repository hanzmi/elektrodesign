import { type Id, type Project, earthMaterialKey } from '@ed/core';
import { type LaidBlock, blockLayout, foundationRebar, foundationTakeoff } from '@ed/geometry';
import { earthingNetwork } from '@ed/services';
import { earthMaterials } from './earthing-cut';

/**
 * Krátké značky částí základů, stejné ve výkresu, nářezu, sešitu i v aplikaci. Platí pro revizi, ve
 * které vznikly: po smazání nebo přidání části se další mohou přečíslovat.
 */
export interface FoundationMarks {
  /** Úsek pasu P1.2; klíč je `pas/úsek`. */
  run: (stripId: Id, runId: Id) => string;
  strip: (id: Id) => string;
  /** Úsek ztraceného bednění B1 a kus v něm B1-R2-3 (řada a pořadí od začátku). */
  wall: (id: Id) => string;
  block: (x: LaidBlock) => string;
  /** Vrstva sítě S1, tabule S1-T2 a díl S1-5. */
  mesh: (id: Id) => string;
  /** Vodič uzemnění Z1; díl Z1-3 a role nebo tyč Z1-R2. */
  conductor: (material: string) => string;
  joint: (nodeId: Id) => string;
  lead: (id: Id) => string;
}

const order = <T>(items: readonly T[], prefix: string) =>
  new Map(items.map((x, i) => [x, `${prefix}${i + 1}`]));

export function foundationMarks(p: Project): FoundationMarks {
  const f = p.foundation;
  const strips = order(f?.strips.map((x) => x.id) ?? [], 'P');
  const runs = new Map<string, string>();
  for (const { strip, runs: own } of foundationTakeoff(p).strips)
    own.forEach((r, i) => runs.set(`${strip.id}/${r.id}`, `${strips.get(strip.id)}.${i + 1}`));
  const walls = order(f?.blockWalls.map((x) => x.id) ?? [], 'B');
  // kladečský plán se počítá, až když je značka kusu potřeba
  let blocks: Map<string, string> | null = null;
  const pieces = () => {
    const out = new Map<string, string>();
    const rows = new Map<string, number>();
    for (const x of [...blockLayout(p).pieces].sort((a, b) => a.atMm - b.atMm)) {
      const row = `${walls.get(x.wallId)}-R${x.row}`;
      const n = (rows.get(row) ?? 0) + 1;
      rows.set(row, n);
      out.set(x.id, `${row}-${n}`);
    }
    return out;
  };
  const meshes = order(f?.meshes.map((x) => x.id) ?? [], 'S');
  const materials = order(earthMaterials(p).map(earthMaterialKey), 'Z');
  const joints = order(
    earthingNetwork(p).joints.map((x) => x.nodeId),
    'U',
  );
  const leads = order(p.earthwork?.leads.map((x) => x.id) ?? [], 'V');
  return {
    strip: (id) => strips.get(id) ?? '',
    run: (stripId, runId) => runs.get(`${stripId}/${runId}`) ?? strips.get(stripId) ?? '',
    wall: (id) => walls.get(id) ?? '',
    block: (x) => (blocks ??= pieces()).get(x.id) ?? '',
    mesh: (id) => meshes.get(id) ?? '',
    conductor: (material) => materials.get(earthMaterialKey(material)) ?? '',
    joint: (id) => joints.get(id) ?? '',
    lead: (id) => leads.get(id) ?? '',
  };
}

/** JSON se seřazenými klíči; po uložení a otevření vyjde stejně. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : typeof x === 'number'
        ? Math.round(x * 1000) / 1000
        : x,
  );

/**
 * Krátká značka podkladů. Změní se, jakmile se změní cokoli, co ovlivní výkres nebo množství
 * základů a uzemnění; ceny a poznámky v jiných částech projektu ji nemění.
 */
export function foundationRevision(p: Project): string {
  const t = foundationTakeoff(p);
  const text = stable([
    p.foundation ?? null,
    t.pieces,
    t.polygons,
    earthingNetwork(p).edges,
    earthingNetwork(p).joints.map((x) => [x.nodeId, x.at]),
    p.earthwork
      ? {
          ...p.earthwork,
          stock: p.earthwork.stock.map(withoutPrice),
          // zápis o kontrole výkres nemění
          joints: Object.entries(p.earthwork.joints).map(([id, { checked: _c, ...x }]) => [id, x]),
        }
      : null,
    ...(p.pipework?.runs.length ? [p.pipework] : []),
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 6);
}
const withoutPrice = (x: NonNullable<Project['earthwork']>['stock'][number]) => ({
  ...x,
  items: x.items.map(({ priceCzk: _price, ...v }) => v),
});

/** Kde v konstrukci je položka výztuže. */
export function rebarPlaces(p: Project, marks: FoundationMarks): Map<Id, string[]> {
  return new Map(
    foundationRebar(p).items.map(({ group }) => [
      group.id,
      group.targets.map((x) =>
        x.kind === 'strip'
          ? x.runId
            ? marks.run(x.stripId, x.runId)
            : marks.strip(x.stripId)
          : x.wallId
            ? marks.wall(x.wallId)
            : 'B',
      ),
    ]),
  );
}
