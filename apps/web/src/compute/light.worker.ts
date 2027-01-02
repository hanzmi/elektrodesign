/// <reference lib="webworker" />
import type { CatalogItem } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import { bakeRoom } from '../twinLight';

export interface LightRequest {
  project: Project;
  roomIds: Id[];
  items: CatalogItem[];
}
/** Světlo na plochách po místnostech; starý výpočet se zruší ukončením vlákna. */
self.onmessage = (e: MessageEvent<LightRequest>) => {
  const byCode = new Map(e.data.items.map((i) => [i.code, i]));
  for (const roomId of e.data.roomIds)
    try {
      const bake = bakeRoom(e.data.project, roomId, (c) => byCode.get(c) ?? null);
      self.postMessage({ roomId, bake });
    } catch (error) {
      self.postMessage({ roomId, bake: null, error: String(error) });
    }
  self.postMessage({ done: true });
};
