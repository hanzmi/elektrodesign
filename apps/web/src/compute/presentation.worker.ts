/// <reference lib="webworker" />
import type { CatalogItem } from '@ed/catalog';
import type { Presentation, Project } from '@ed/core';
import { frameZip, mp4Header } from '@ed/io';
import { clipOf } from '../export/clip';
import { ClipStage } from '../export/clip-stage';

export type ClipRequest =
  | {
      kind: 'open';
      project: Project;
      presentation: Presentation;
      assets: Record<string, Uint8Array>;
      items: CatalogItem[];
      now: number;
    }
  /** Jiné scény, délky nebo formát téhož domu. */
  | { kind: 'retime'; presentation: Presentation; now: number }
  | { kind: 'frame'; index: number }
  | { kind: 'export'; as: 'video' | 'frames' };
export type ClipReply =
  | { kind: 'preparing'; share: number }
  | {
      kind: 'ready';
      revision: string;
      total: number;
      scenes: { id: string; start: number; frames: number }[];
      /** null = prohlížeč neumí zakódovat video, zbývají jednotlivé snímky. */
      codec: string | null;
    }
  | { kind: 'frame'; index: number; image: ImageBitmap }
  | { kind: 'progress'; done: number; total: number }
  | { kind: 'file'; name: string; blob: Blob; last: boolean }
  | { kind: 'error'; message: string };

const send = (r: ClipReply, move: Transferable[] = []) => self.postMessage(r, move);
const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'vp09.00.40.08'];
/** Kolik snímků patří do jednoho ZIP, aby se vešel do paměti. */
const ZIP_FRAMES = 240;
let stage: ClipStage | null = null;
let project: Project | null = null;
let codec: VideoEncoderConfig | null = null;

async function pickCodec({ clip: { width, height, fps } }: ClipStage) {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const name of CODECS) {
    const config: VideoEncoderConfig = {
      ...{ codec: name, width, height, framerate: fps },
      ...{ bitrate: Math.round(width * height * fps * 0.16), latencyMode: 'quality' },
      ...(name.startsWith('avc1') && { avc: { format: 'avc' } }),
    };
    const ok = await VideoEncoder.isConfigSupported(config).catch(() => null);
    if (ok?.supported) return config;
  }
  return null;
}
async function video({ clip, canvas }: ClipStage, draw: (i: number) => void) {
  const samples: { data: Uint8Array<ArrayBuffer>; key: boolean }[] = [];
  let description: Uint8Array | undefined;
  let failed: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
      const d = meta?.decoderConfig?.description;
      if (d)
        description = ArrayBuffer.isView(d)
          ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice()
          : new Uint8Array(d as ArrayBuffer).slice();
    },
    error: (e) => (failed = e),
  });
  encoder.configure(codec!);
  for (let i = 0; i < clip.total; i++) {
    draw(i);
    const at = (n: number) => Math.round((n * 1e6) / clip.fps);
    const frame = new VideoFrame(canvas, { timestamp: at(i), duration: at(i + 1) - at(i) });
    encoder.encode(frame, { keyFrame: i % (clip.fps * 2) === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 3 && !failed) await new Promise((r) => setTimeout(r, 2));
    if (failed) throw failed;
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  if (samples.length !== clip.total) throw new Error('Kodér vynechal snímky.');
  const header = mp4Header({
    ...{ codec: codec!.codec, width: clip.width, height: clip.height, fps: clip.fps },
    ...{ description, samples, comment: `Stavonaut, revize ${clip.revision}` },
  });
  const blob = new Blob([header.slice(), ...samples.map((s) => s.data)], { type: 'video/mp4' });
  send({ kind: 'file', name: 'prezentace.mp4', blob, last: true });
}
async function frames({ clip, canvas }: ClipStage, draw: (i: number) => void) {
  let files: Record<string, Uint8Array> = {};
  let part = 1;
  for (let i = 0; i < clip.total; i++) {
    draw(i);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    files[`snimek-${String(i + 1).padStart(5, '0')}.jpg`] = new Uint8Array(
      await jpeg.arrayBuffer(),
    );
    const last = i === clip.total - 1;
    if (!last && (i + 1) % ZIP_FRAMES) continue;
    const blob = new Blob([frameZip(files).slice()], { type: 'application/zip' });
    send({ kind: 'file', name: `prezentace-snimky-${part++}.zip`, blob, last });
    files = {};
  }
}

/** Jedno vlákno na prezentaci. Ukončení vlákna uvolní plátna, kodér i rozdělané snímky. */
self.onmessage = async (e: MessageEvent<ClipRequest>) => {
  const m = e.data;
  try {
    if (m.kind === 'open' || m.kind === 'retime') {
      if (m.kind === 'open') project = m.project;
      const clip = clipOf(project!, m.presentation, m.now);
      if (!clip) return send({ kind: 'error', message: 'empty' });
      const onStep = (share: number) => send({ kind: 'preparing', share });
      if (m.kind === 'retime') stage!.retime(clip, onStep);
      else stage = await ClipStage.open(m.project, clip, m.assets, m.items, onStep);
      codec = await pickCodec(stage!);
      const { revision, total, scenes } = clip;
      send({ kind: 'ready', revision, total, scenes, codec: codec?.codec ?? null });
    } else if (!stage) throw new Error('Prezentace není připravená.');
    else if (m.kind === 'frame') {
      stage.draw(m.index);
      const image = await createImageBitmap(stage.canvas);
      send({ kind: 'frame', index: m.index, image }, [image]);
    } else {
      const { total } = stage.clip;
      const draw = (i: number) => {
        stage!.draw(i);
        if (i % 5 === 4 || i === total - 1) send({ kind: 'progress', done: i + 1, total });
      };
      await (m.as === 'video' ? video(stage, draw) : frames(stage, draw));
    }
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
