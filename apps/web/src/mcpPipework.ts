import type { Id, Project } from '@ed/core';
import { pipePrices } from '@ed/electrical';
import {
  type PipePartInput,
  type PlacedPipe,
  pipeAssemblies,
  pipeBill,
  pipeClashes,
  pipeLocalEnds,
  previewPipeParts,
  proposePipeFill,
  splitPipeRoute,
} from '@ed/geometry';
import type { z } from 'zod';
import i18n from './i18n';
import type { features } from './mcpFeatures';

type Query = NonNullable<z.output<(typeof features)['service_check']['schema']>['pipes']>;
const mm = (v: number) => Math.round(v * 100) / 100;
const orNull = (v: number | null) => (v === null ? null : mm(v));
const endRow = (e: PlacedPipe['ends'][number]) => ({
  end: e.index,
  joint: e.spec.joint,
  profileId: e.spec.profileId,
  at: e.at.map(mm),
  dir: e.dir.map((v) => Math.round(v * 1e5) / 1e5),
  invertMm: orNull(e.invertMm),
  insertMm: orNull(e.insertMm),
  mate: e.mate,
  state: e.mark?.state ?? null,
});
const partRow = (x: PlacedPipe) => ({
  id: x.part.id,
  mark: x.mark,
  product: x.product.name,
  productId: x.product.id,
  family: x.product.family,
  lengthMm: orNull(x.lengthMm),
  gainMm: mm(x.gainMm),
  trimMm: mm(x.part.trimMm),
  plainMm: orNull(x.part.plainMm),
  slopePct: orNull(x.slopePct),
  fallMm: orNull(x.fallMm),
  rollDeg: mm(x.part.rollDeg),
  origin: x.part.origin,
  locked: x.part.locked,
  ends: x.ends.map(endRow),
});

/** Čtení sestav potrubí ze skutečných dílů; stejné výpočty jako v pohledu Instalace. */
export function pipeView(
  p: Project,
  view: string,
  runId: string | undefined,
  { offset, limit }: { offset: number; limit: number },
) {
  const all = pipeAssemblies(p);
  if (runId && !all.some((a) => a.run.id === runId)) throw new Error('Sestava neexistuje.');
  const own = all.filter((a) => !runId || a.run.id === runId);
  const page = <T>(rows: T[]) => ({
    total: rows.length,
    items: rows.slice(offset, offset + limit),
  });
  if (view === 'pipeCatalog') {
    const { profiles = [], products = [], stock = [], cut = null } = p.pipework ?? {};
    return {
      profiles,
      stock,
      cut,
      ...page(products.map((x) => ({ ...x, missing: pipeLocalEnds(x).gaps }))),
    };
  }
  if (view === 'pipeParts') return page(own.flatMap((a) => a.parts.map(partRow)));
  if (view === 'pipeCuts') {
    const { rows, seals, cuts, issues, lengths } = pipeBill(p, runId as Id | undefined);
    return {
      lengths,
      issues,
      buy: rows.map(({ product, count, packs, parts }) => ({
        ...{ productId: product.id, name: product.name, code: product.code, count, packs },
        marks: parts.map((x) => x.mark),
      })),
      seals,
      ...page(cuts.map(({ product, ...x }) => ({ ...x, product: product.name }))),
    };
  }
  if (view === 'pipeFindings') {
    const ids = new Set(own.map((a) => a.run.id));
    const markOf = (id: Id | null) =>
      own.flatMap((a) => a.parts).find((x) => x.part.id === id)?.mark ?? null;
    return page([
      ...own.flatMap((a) =>
        a.issues.map((x) => ({
          kind: 'issue' as const,
          ...{ ...x, mark: markOf(x.partId) ?? a.mark },
          text: i18n.t(`pipework.issue.${x.code}`, { value: x.value, limit: x.limit }),
        })),
      ),
      ...pipeClashes(p)
        .filter((x) => ids.has(x.runId))
        .map(({ kind, ...x }) => ({
          ...{ kind: 'clash' as const, with: kind },
          ...x,
          text: i18n.t(`pipework.clash.${kind}`, { name: x.other }),
        })),
    ]);
  }
  return page(
    own.map(({ run: { parts, ...run }, mark, ends, issues }) => ({
      ...run,
      ...{ mark, parts: parts.length, issues: issues.length },
      openEnds: ends,
      lengthMm: mm(all.find((a) => a.run.id === run.id)!.parts.reduce((n, x) => n + x.gainMm, 0)),
    })),
  );
}

/** Náhled dílů, doplnění k cíli a rozložení trasy; vrací příkaz ke schválení, nic nemění. */
export function pipeProposal(p: Project, q: Query) {
  if (q.split) {
    const found = splitPipeRoute(
      p,
      {
        ...{ routeId: q.split.routeId as Id, fromNodeId: q.split.fromNodeId as Id },
        ...{ profileId: q.split.profileId as Id, joint: q.split.joint },
      },
      pipePrices(p),
    );
    if (!found) throw new Error('Trasu z tohoto konce rozložit nejde.');
    const { run, parts, ...rest } = found;
    return {
      ...rest,
      ...(parts.length && { command: { type: 'pipework.layRun', payload: { run, parts } } }),
    };
  }
  const runId = q.runId as Id | undefined;
  const a = pipeAssemblies(p).find((x) => x.run.id === runId);
  if (!a || !runId) throw new Error('Zadejte pipes.runId z pohledu pipeRuns.');
  const on = (q.on ?? null) as { partId: Id; end: number } | null;
  const add = (parts: PipePartInput[]) => ({
    type: 'pipework.addParts',
    payload: { runId, on, parts },
  });
  if (q.fill) {
    const { target, productIds } = q.fill;
    const found = proposePipeFill(
      p,
      { runId, on, target: target as never, productIds: productIds as Id[] | undefined },
      pipePrices(p),
    );
    return {
      ...found,
      plans: found.plans.map(({ parts, ...x }) => ({ ...x, command: add(parts) })),
    };
  }
  const parts = q.preview as PipePartInput[];
  const seen = previewPipeParts(p, { runId, on, parts });
  if ('error' in seen) throw new Error(seen.error);
  return {
    added: seen.added.map(partRow),
    issues: seen.assembly.issues.length - a.issues.length,
    command: add(parts),
  };
}
