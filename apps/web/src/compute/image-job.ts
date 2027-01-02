import type { CatalogItem } from '@ed/catalog';
import type { Project, ViewImage } from '@ed/core';
import { type Film, addTile, createFilm } from '@ed/geometry';
import {
  type FinishedImage,
  type ImageScene,
  type ImageTile,
  type ImageView,
  imageTiles,
} from '../export/quality-image';
import type { ImageReply, ImageRequest } from './image.worker';

export interface ImageInput {
  project: Project;
  name: string;
  view: ImageView;
  image: ViewImage;
  items: CatalogItem[];
  assets: Record<string, Uint8Array>;
}
export interface ImageEvents {
  /** Přibyla dlaždice; film se dál mění, kdo ho kreslí, ať si vezme jen ji. */
  tile?: (film: Film, tile: ImageTile) => void;
  progress?: (done: number, total: number) => void;
}
export interface ImageJob {
  /** null = zrušeno. */
  result: Promise<FinishedImage | null>;
  /** Ukončí počítání a připraví obrázek z toho, co je hotové. */
  finish: () => void;
  cancel: () => void;
}
/** Jedno vlákno zůstává prohlížeči, každé další drží kopii scény. */
function threads(scene: ImageScene) {
  const { positions, textures } = scene.trace;
  const bytes = positions.length * 20 + textures.reduce((s, t) => s + t.data.length, 0);
  const cores = Math.max(1, (navigator.hardwareConcurrency || 4) - 1);
  return Math.max(1, Math.min(cores, 12, Math.floor((512 * 1024 * 1024) / bytes)));
}

export function startImage(input: ImageInput, on: ImageEvents = {}): ImageJob {
  const pool: Worker[] = [];
  const end = () => pool.splice(0).forEach((w) => w.terminate());
  let settle!: (r: FinishedImage | null) => void;
  let fail!: (e: Error) => void;
  const result = new Promise<FinishedImage | null>((a, b) => {
    settle = (r) => (end(), a(r));
    fail = (e) => (end(), b(e));
  });
  const open = (reply: (r: ImageReply, w: Worker) => void) => {
    const w = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' });
    w.onerror = (e) => fail(new Error(e.message));
    w.onmessage = (e: MessageEvent<ImageReply>) =>
      e.data.kind === 'error' ? fail(new Error(e.data.message)) : reply(e.data, w);
    pool.push(w);
    return { w, send: (m: ImageRequest, move: Transferable[] = []) => w.postMessage(m, move) };
  };
  const { project, view, image, items, assets, name } = input;
  let film: Film | null = null;
  let scene: ImageScene | null = null;
  const develop = () => {
    if (!film || !scene) return;
    end();
    const last = film;
    film = null;
    const { info, notes } = scene;
    const { send } = open((r) => r.kind === 'image' && settle(r.image));
    send(
      {
        ...{ kind: 'finish', house: project.name, name, view, image },
        ...{ scene: { info, notes }, film: last },
      },
      [last.sum.buffer, last.samples.buffer] as ArrayBuffer[],
    );
  };
  const first = open((r) => {
    if (r.kind !== 'scene') return;
    scene = r.scene;
    try {
      film = createFilm(image.width, image.height);
    } catch {
      return fail(new Error('memory'));
    }
    const tiles = imageTiles(image);
    let next = 0;
    let done = 0;
    end();
    const give = (w: Worker) => {
      const tile = tiles[next++];
      if (tile) w.postMessage({ kind: 'tile', tile } satisfies ImageRequest);
    };
    for (let i = threads(r.scene); i > 0; i--)
      open((q, w) => {
        if (q.kind === 'ready') {
          // dvě zakázky dopředu, aby vlákno nečekalo na hlavní stránku
          give(w);
          give(w);
        } else if (q.kind === 'tile' && film) {
          addTile(film, q.tile, q.data);
          on.tile?.(film, q.tile);
          on.progress?.(++done, tiles.length);
          if (done === tiles.length) develop();
          else give(w);
        }
      }).send({ kind: 'scene', scene: r.scene, image });
  });
  first.send({ kind: 'prepare', project, view, image, items, assets });
  return {
    result,
    // bez jediného celého průchodu by v obraze zůstala prázdná místa
    finish: () => film?.samples.every(Boolean) && develop(),
    cancel: () => settle(null),
  };
}

/** Vše, co obraz může změnit. Uložené pohledy ne: výběr nastavení by jinak zrušil vlastní výpočet. */
export function sameScene(a: Project, b: Project): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Project>;
  keys.delete('visual');
  const [u, v] = [a.visual, b.visual];
  return (
    [...keys].every((k) => a[k] === b[k]) &&
    (['materials', 'surfaces', 'models'] as const).every(
      // první uložený pohled založí prázdné seznamy, vzhled tím nemění
      (k) => u?.[k] === v?.[k] || (!u?.[k]?.length && !v?.[k]?.length),
    )
  );
}
