import type { VisualModel } from '@ed/core';
import { openDb } from './db';
import { useProjectStore } from './store';

/** Model v osobní knihovně prohlížeče. Do projektu i do souboru se dostane jen odkazem podle obsahu. */
export interface OwnModel {
  assetId: string;
  model: VisualModel;
  bytes: Uint8Array;
  savedAt: string;
}
export async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const ownModels = () => openDb().models.orderBy('savedAt').reverse().toArray();
export const keepModel = (model: VisualModel, bytes: Uint8Array) =>
  openDb().models.put({
    ...{ assetId: model.assetId, model, bytes },
    savedAt: new Date().toISOString(),
  });
export const forgetModel = (assetId: string) => openDb().models.delete(assetId);

/** Doplní modely, které v souboru stavby nejsou, ale tento prohlížeč je má v osobní knihovně. */
export async function fillModels() {
  const { project, assets, addAsset } = useProjectStore.getState();
  const missing = (project.visual?.models ?? []).filter((m) => !assets[m.assetId]);
  if (!missing.length) return;
  try {
    for (const m of missing) {
      const own = await openDb().models.get(m.assetId);
      // jiná stavba se mezitím mohla otevřít, příloha podle obsahu jí neuškodí
      if (own && (await sha256(own.bytes)) === m.assetId.slice(7, 71))
        addAsset(m.assetId, own.bytes);
    }
  } catch {
    // bez úložiště zůstane místo modelu náhradní tvar
  }
}
