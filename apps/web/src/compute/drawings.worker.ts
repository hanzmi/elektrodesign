/// <reference lib="webworker" />
import type { CatalogItem } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import type { BuildingSet } from '@ed/electrical';
import {
  type SetExport,
  type SetExportOptions,
  drawSet,
  exportDrawingSet,
} from '../export/drawing-set';
import i18n from '../i18n';

export type DrawingsRequest =
  | { kind: 'draw'; project: Project }
  | {
      kind: 'export';
      project: Project;
      options: SetExportOptions;
      items: CatalogItem[];
      ports: ReadonlyMap<Id, string>;
    };
export type DrawingsReply =
  | { kind: 'set'; set: BuildingSet }
  | { kind: 'progress'; done: number; total: number }
  | { kind: 'file'; file: SetExport }
  | { kind: 'error'; message: string };
const send = (r: DrawingsReply) => self.postMessage(r);

/** Kreslení a export sady. Zruší se ukončením vlákna, neúplný soubor se tak nikdy neodešle. */
self.onmessage = async (e: MessageEvent<DrawingsRequest>) => {
  const q = e.data;
  try {
    if (q.kind === 'draw') return send({ kind: 'set', set: drawSet(q.project, i18n.t) });
    const byCode = new Map(q.items.map((i) => [i.code, i]));
    const progress = (done: number, total: number) => send({ kind: 'progress', done, total });
    const file = await exportDrawingSet(
      q.project,
      q.options,
      (c) => byCode.get(c) ?? null,
      q.ports,
      i18n.t,
      progress,
    );
    send({ kind: 'file', file });
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
