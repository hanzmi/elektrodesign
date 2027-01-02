/// <reference lib="webworker" />
import type { CatalogItem } from '@ed/catalog';
import type { Project } from '@ed/core';
import type { RoutedCable } from '@ed/electrical';
import type { JobReply } from '../editor/useExportJob';
import { type Handover, type HandoverOptions, houseHandover } from '../export/house-model';
import i18n from '../i18n';

export interface HandoverRequest {
  project: Project;
  options: HandoverOptions;
  items: CatalogItem[];
  cables: RoutedCable[];
  assets: Record<string, Uint8Array>;
}
self.onmessage = (e: MessageEvent<HandoverRequest>) => {
  const { project, options, items, cables, assets } = e.data;
  const byCode = new Map(items.map((i) => [i.code, i]));
  const send = (r: JobReply<Handover>) => self.postMessage(r);
  try {
    const input = {
      asset: (id: string) => assets[id] ?? null,
      itemOf: (c: string) => byCode.get(c) ?? null,
      cables,
    };
    send({ kind: 'file', file: houseHandover(project, options, input, i18n.t) });
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
