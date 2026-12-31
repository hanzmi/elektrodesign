import {
  type Id,
  type PipeTarget,
  type PipeUse,
  type Project,
  effectiveRouteNodes,
} from '@ed/core';
import {
  type PipeAssembly,
  type PipePartInput,
  type PipePreview,
  type V3,
  pipeAssemblies,
  pipeExit,
  previewPipeParts,
} from '@ed/geometry';
import { UNIT_PORTS } from '@ed/services';
import type { TFunction } from 'i18next';

export type PipeOn = { partId: Id; end: number };
/** Co je v sestavě vybrané; po změně projektu se neplatný výběr dopočítá znovu. */
export interface PipeView {
  runId: Id | null;
  partId: Id | null;
  on: PipeOn | null;
  /** Rozepsané díly, které se ukazují v náhledu. */
  draft: PipePartInput[] | null;
  /** Kam větev míří. */
  goal: PipeTarget | null;
  spot: { floorId: Id; at: V3 } | null;
}
export const NO_PIPE_VIEW: PipeView = {
  ...{ runId: null, partId: null, on: null, draft: null, goal: null, spot: null },
};
/** Klepnutí do nákresu pro místo cíle nebo začátku. */
export interface PipePick {
  active: string | null;
  start: (key: string, done: (at: { x: number; y: number }) => void) => void;
  stop: () => void;
}

export interface PipeCurrent {
  list: PipeAssembly[];
  a: PipeAssembly | null;
  /** Aktivní volný konec; null = začátek prázdné sestavy, nebo žádný volný není. */
  on: PipeOn | null;
  preview: PipePreview | { error: string } | null;
}
const same = (a: PipeOn | null | undefined, b: PipeOn) => a?.partId === b.partId && a.end === b.end;

export function currentPipes(p: Project, use: PipeUse, view: PipeView): PipeCurrent {
  const list = pipeAssemblies(p).filter((x) => x.run.use === use);
  const a = list.find((x) => x.run.id === view.runId) ?? list[0] ?? null;
  if (!a) return { list, a, on: null, preview: null };
  const open = (e: PipeOn) => !endOf(a, e)?.mark;
  const on = a.ends.find((e) => same(view.on, e)) ?? a.ends.filter(open).at(-1) ?? null;
  const preview =
    view.draft && (on || !a.parts.length)
      ? previewPipeParts(p, { runId: a.run.id, on, parts: view.draft })
      : null;
  return { list, a, on, preview };
}
export const endOf = (a: PipeAssembly, e: PipeOn) =>
  a.parts.find((x) => x.part.id === e.partId)?.ends[e.end] ?? null;

/** Po přidání pokračuje „+“ na konci posledního nového dílu, jinak na dalším volném. */
export function nextOn(p: Project, runId: Id, before: ReadonlySet<Id>): PipeOn | null {
  const a = pipeAssemblies(p).find((x) => x.run.id === runId);
  const last = a?.parts.filter((x) => !before.has(x.part.id)).at(-1);
  if (!a || !last) return null;
  const end = pipeExit(last.product, last.part.own);
  return a.ends.find((e) => e.partId === last.part.id && e.end === end) ?? a.ends.at(-1) ?? null;
}

/** Který konec dílu to je, slovy. */
export function endName(a: PipeAssembly, e: PipeOn, t: TFunction): string {
  const x = a.parts.find((v) => v.part.id === e.partId);
  if (!x) return '';
  const role =
    e.end === pipeExit(x.product, x.part.own)
      ? 'onward'
      : e.end === x.part.own
        ? 'start'
        : x.product.ends.length > 2
          ? 'side'
          : 'end';
  return `${x.mark} ${t(`pipework.role.${role}`)}`;
}

export const targetKey = (x: PipeTarget | null) =>
  !x
    ? ''
    : x.kind === 'place'
      ? 'place'
      : x.kind === 'end'
        ? `end:${x.partId}:${x.end}`
        : `${x.kind}:${x.id}`;
export function targetFrom(key: string, floorId: Id): PipeTarget | null {
  const [kind, id, end] = key.split(':');
  if (kind === 'place') return { kind: 'place', floorId, x: 0, y: 0, zMm: 0 };
  if (kind === 'end') return { kind: 'end', partId: id as Id, end: Number(end) };
  return kind === 'unit' || kind === 'node' ? { kind, id: id as Id } : null;
}
/** Kam může větev vést: spotřebiče, konce nakreslené kanalizace a volné konce jiných sestav. */
export function targetOptions(p: Project, a: PipeAssembly, t: TFunction): [string, string][] {
  const out: [string, string][] = [];
  if (a.run.use === 'sewage') {
    for (const u of Object.values(p.units))
      if (UNIT_PORTS[u.kind].some((x) => x.medium === 'sewage'))
        out.push([`unit:${u.id}`, u.name || t(`services.kind.${u.kind}`)]);
    const nodes = effectiveRouteNodes(p);
    for (const id of new Set(
      Object.values(p.routeEdges)
        .filter((e) => p.routes[e.routeId]?.discipline === 'waste')
        .flatMap((e) => [e.a, e.b]),
    )) {
      const n = nodes[id];
      const route = Object.values(p.routeEdges).find((e) => e.a === id || e.b === id)!;
      if (n)
        out.push([
          `node:${id}`,
          t('pipework.target.node', {
            name: p.routes[route.routeId]!.label,
            x: Math.round(n.x),
            y: Math.round(n.y),
          }),
        ]);
    }
  }
  for (const b of pipeAssemblies(p)) {
    if (b.run.use !== a.run.use) continue;
    for (const e of b.ends) if (b !== a) out.push([`end:${e.partId}:${e.end}`, endName(b, e, t)]);
  }
  return out;
}
