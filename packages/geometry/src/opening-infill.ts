import type { Opening } from '@ed/core';
import { panelSpansMm, defaultPanels } from './sliding';

/** Pouze náhled. Osa u jde po stěně, v doprava od osy, z od spodku otvoru. */
export type InfillRole = 'frame' | 'glass' | 'leaf' | 'sill' | 'hardware' | 'pocket' | 'gate';
export interface InfillBox {
  role: InfillRole;
  u: number;
  v: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}
export function openingInfill(o: Opening, wallDepth: number, outward: number) {
  const parts: InfillBox[] = [];
  const { widthMm: w, heightMm: h, kind } = o;
  if (kind === 'passage' || Math.min(w, h, wallDepth) <= 0) return parts;
  const box = (
    role: InfillRole,
    u: number,
    v: number,
    z: number,
    width: number,
    depth: number,
    height: number,
  ) => {
    if (Math.min(width, depth, height) > 0) parts.push({ role, u, v, z, width, depth, height });
  };
  const rail = Math.min(54, w / 10, h / 10),
    depth = Math.min(wallDepth * 0.8, 82);
  const rim = (u: number, v: number, width: number, bar: number, d: number) => {
    for (const side of [-1, 1]) {
      box('frame', u + (side * (width - bar)) / 2, v, h / 2, bar, d, h);
      box('frame', u, v, h / 2 + (side * (h - bar)) / 2, width - 2 * bar, d, bar);
    }
  };
  const sliding = o.panels ?? defaultPanels(kind);
  const spans = panelSpansMm(
    w,
    sliding ??
      (kind === 'frenchDoor'
        ? [
            { share: 0.5, slide: null },
            { share: 0.5, slide: null },
          ]
        : [{ share: 1, slide: null }]),
  );
  const side = o.swing?.side === 'left' ? -1 : 1;
  for (const { startMm, endMm, panel } of spans) {
    const u = (startMm + endMm - w) / 2,
      width = endMm - startMm;
    const bar = Math.min(rail, width / 5),
      d = sliding ? depth * 0.48 : depth;
    const v = sliding ? (panel.slide ? 1 : -1) * side * depth * 0.25 : 0;
    rim(u, v, width, bar, d);
    if (kind === 'gate') {
      const rows = Math.max(1, Math.min(40, Math.round(h / 420))),
        pitch = (h - 2 * bar) / rows;
      for (let i = 0; i < rows; i++)
        box('gate', u, v, bar + pitch * (i + 0.5), width - 2 * bar, d * 0.75, pitch * 0.99);
      continue;
    }
    const solid = kind === 'door' || kind === 'pocketDoor';
    box(
      solid ? 'leaf' : 'glass',
      u,
      v,
      h / 2,
      width - 2 * bar,
      d * (solid ? 0.72 : 0.24),
      h - 2 * bar,
    );
    const handle = panel.slide ?? o.swing?.hinge;
    if (handle && (!sliding || panel.slide)) {
      const edge = kind === 'frenchDoor' ? (u < 0 ? 1 : -1) : handle === 'start' ? 1 : -1;
      for (const sign of [-1, 1])
        box(
          'hardware',
          u + edge * (width / 2 - bar * 0.6),
          v + sign * (d / 2 + 10),
          Math.min(1050, h * 0.52),
          Math.min(18, bar * 0.5),
          20,
          Math.min(210, h * 0.25),
        );
    }
  }
  if (kind === 'pocketDoor') {
    const at = o.swing?.hinge === 'end' ? w : -w;
    for (const sign of [-1, 1])
      box('pocket', at, sign * wallDepth * 0.45, h / 2, w, wallDepth * 0.1, h);
  }
  if (kind === 'window' && o.sillMm > 0)
    box(
      'sill',
      0,
      outward * ((wallDepth + depth) / 4 + 15),
      Math.min(10, h / 16),
      w,
      (wallDepth - depth) / 2 + 30,
      Math.min(20, h / 8),
    );
  return parts;
}
/** Šířka otočného křídla. */
export const doorLeafMm = (o: Pick<Opening, 'doorSize' | 'widthMm'>) =>
  Math.min(o.doorSize?.widthMm ?? o.widthMm, o.widthMm);
