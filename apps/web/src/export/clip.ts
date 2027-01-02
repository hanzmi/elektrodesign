import type { Presentation, Project } from '@ed/core';
import {
  type PresentationClip,
  type PresentationFrame,
  buildingSet,
  eyeOf,
  frameInk,
  presentationClip,
  titleBox,
  withoutNames,
} from '@ed/electrical';
import { VECTOR_STROKES } from '@ed/io';
import i18n from '../i18n';

/** Klip ze současného projektu. Bez DOM, stejný pro náhled, export i MCP. */
export function clipOf(p: Project, o: Presentation, now = Date.now()): PresentationClip | null {
  const shown = o.anonymous ? withoutNames(p) : p;
  const set = buildingSet(shown, (k, v) => i18n.t(k, v ?? {}), {
    ...{ date: new Date(now).toLocaleDateString('cs-CZ'), anonymous: o.anonymous },
  });
  return presentationClip(shown, o, set, now);
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Kresba a titulek snímku jako SVG. Dům v něm není, ten kreslí grafická karta. */
export function frameSvg(clip: PresentationClip, f: PresentationFrame): string {
  const { width, height } = clip;
  const ink = frameInk(clip, f).map((i) => {
    if (i.kind === 'text') {
      const turn = i.angle ? ` transform="rotate(${i.angle} ${r1(i.x)} ${r1(i.y)})"` : '';
      return `<text x="${r1(i.x)}" y="${r1(i.y)}" font-size="${r1(i.size)}" text-anchor="${i.anchor}" opacity="${r1(i.alpha)}"${turn}>${esc(i.text)}</text>`;
    }
    const s = VECTOR_STROKES[i.stroke];
    const d = i.pts.map(([x, y], k) => `${k ? 'L' : 'M'}${r1(x)} ${r1(y)}`).join('');
    return `<path d="${d}${i.closed ? 'Z' : ''}" fill="${i.fill ? s.color : 'none'}" stroke="${s.color}" stroke-width="${r1(Math.max(0.8, s.width * i.pxPerMm))}" opacity="${r1(i.alpha)}"/>`;
  });
  const box = f.title && titleBox(f.title.text, width, height, (x, size) => x.length * size * 0.6);
  const title = (box?.lines ?? []).map(
    (line, i) =>
      `<text x="${r1(box!.x + box!.size / 2)}" y="${r1(box!.y + box!.size * (1.15 + i * 1.25))}" font-size="${r1(box!.size)}" font-weight="700">${esc(line)}</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="sans-serif">${ink.join('')}${title.join('')}</svg>`;
}
/** Kamera snímku ve tvaru uloženého pohledu, mm projektu. */
export function frameCamera({ camera }: PresentationFrame) {
  const point = ([x, y, z]: readonly [number, number, number]) => ({
    ...{ x: Math.round(x), y: Math.round(y), z: Math.round(z) },
  });
  return {
    ...{ position: point(eyeOf(camera)), target: point(camera.target) },
    ...{ fovDeg: r1(camera.fovDeg), heightAtTargetMm: r1(camera.halfH * 2) },
  };
}
