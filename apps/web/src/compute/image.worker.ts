/// <reference lib="webworker" />
import type { CatalogItem } from '@ed/catalog';
import type { Project, ViewImage } from '@ed/core';
import { type Film, type TraceTexture, type Tracer, createTracer } from '@ed/geometry';
import type { ModelImage } from '@ed/io';
import {
  type FinishedImage,
  type ImageScene,
  type ImageTile,
  type ImageView,
  finishImage,
  imageScene,
  renderTile,
} from '../export/quality-image';
import i18n from '../i18n';

export type ImageRequest =
  | {
      kind: 'prepare';
      project: Project;
      view: ImageView;
      image: ViewImage;
      items: CatalogItem[];
      assets: Record<string, Uint8Array>;
    }
  | { kind: 'scene'; scene: ImageScene; image: ViewImage }
  | { kind: 'tile'; tile: ImageTile }
  | {
      kind: 'finish';
      house: string;
      name: string;
      view: ImageView;
      image: ViewImage;
      scene: Pick<ImageScene, 'info' | 'notes'>;
      film: Film;
    };
export type ImageReply =
  | { kind: 'scene'; scene: ImageScene }
  | { kind: 'ready' }
  | { kind: 'tile'; tile: ImageTile; data: Float32Array<ArrayBuffer> }
  | { kind: 'image'; image: FinishedImage }
  | { kind: 'error'; message: string };

/** Větší textura by v obraze nebyla poznat, jen by ji každé vlákno drželo v paměti. */
const MAX_TEXTURE = 2048;
async function decode(image: ModelImage): Promise<TraceTexture> {
  const bitmap = await createImageBitmap(new Blob([image.bytes.slice()], { type: image.mime }));
  const k = Math.min(1, MAX_TEXTURE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * k));
  const height = Math.max(1, Math.round(bitmap.height * k));
  const canvas = new OffscreenCanvas(width, height).getContext('2d')!;
  canvas.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { width, height, data: canvas.getImageData(0, 0, width, height).data };
}

let work: { tracer: Tracer; scene: ImageScene; image: ViewImage } | null = null;
const send = (r: ImageReply, move: Transferable[] = []) => self.postMessage(r, move);
self.onmessage = async (e: MessageEvent<ImageRequest>) => {
  const m = e.data;
  try {
    if (m.kind === 'prepare') {
      const byCode = new Map(m.items.map((i) => [i.code, i]));
      const input = {
        asset: (id: string) => m.assets[id] ?? null,
        itemOf: (c: string) => byCode.get(c) ?? null,
        cables: [],
      };
      const scene = await imageScene(m.project, m.view, m.image, input, i18n.t, decode);
      send({ kind: 'scene', scene });
    } else if (m.kind === 'scene') {
      work = { tracer: createTracer(m.scene.trace), scene: m.scene, image: m.image };
      send({ kind: 'ready' });
    } else if (m.kind === 'tile') {
      const data = renderTile(work!.tracer, work!.scene, work!.image, m.tile);
      send({ kind: 'tile', tile: m.tile, data }, [data.buffer]);
    } else {
      const image = finishImage(m.house, m.name, m.view, m.image, m.scene, m.film);
      send({ kind: 'image', image });
    }
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
