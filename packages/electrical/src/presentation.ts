import {
  type Presentation,
  type PresentationScene,
  type Project,
  presentationFrames,
  presentationSize,
} from '@ed/core';
import {
  type VisualScene,
  applyPlacement,
  projectSun,
  resolveFloorRooms,
  sceneRevision,
  visualScene,
} from '@ed/geometry';
import { type BuildTimeline, buildTimeline } from './build-timeline';
import type { DrawingItem, DrawingStroke } from './panel/drawing';
import type { BuildingSet, SetSheet } from './plan/building-set';

/**
 * Prezentace domu po snímcích. Čistá funkce projektu a pořadí snímku: náhled, export i MCP dostanou
 * totéž. Půdorys i dům kreslí jedna kamera nad stejnými body, proto na sebe navazují.
 */
type P3 = readonly [number, number, number];
type P2 = [number, number];

// ---- kamera

/**
 * Kamera daná rovinou, na kterou se dívá: `halfH` je polovina výšky obrazu v mm v místě `target`.
 * Při změně zorného pole tak velikost kresby v té rovině drží. fovDeg 0 = rovnoběžné promítání.
 */
export interface ClipCamera {
  /** Souřadnice projektu, mm; z nad ±0. */
  target: P3;
  /** Směr pohledu v půdorysu: 0 = k hornímu okraji výkresu, 90 = doprava. */
  yawDeg: number;
  /** 90 = kolmo shora, 0 = vodorovně. */
  pitchDeg: number;
  halfH: number;
  fovDeg: number;
}
const rad = Math.PI / 180;
/** Pod tímhle úhlem se promítá rovnoběžně; rozdíl je menší než zlomek bodu. */
const FLAT_DEG = 0.05;
export const isFlat = (c: ClipCamera) => c.fovDeg < FLAT_DEG;
export function cameraAxes(c: ClipCamera) {
  const [s, k] = [Math.sin(c.yawDeg * rad), Math.cos(c.yawDeg * rad)];
  const [v, h] = [Math.sin(c.pitchDeg * rad), Math.cos(c.pitchDeg * rad)];
  return {
    right: [k, s, 0] as P3,
    up: [s * v, -k * v, h] as P3,
    forward: [s * h, -k * h, -v] as P3,
  };
}
/** Vzdálenost oka od roviny pohledu. */
export const eyeDistance = (c: ClipCamera) =>
  c.halfH / Math.tan((Math.max(c.fovDeg, FLAT_DEG) * rad) / 2);
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const plus = (a: P3, b: P3, k: number): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
/** Poloha oka; rovnoběžná kamera stojí mimo scénu. */
export const eyeOf = (c: ClipCamera): P3 => plus(c.target, cameraAxes(c).forward, -eyeDistance(c));
/** Bod projektu v obraze: střed 0, okraje ±1, y nahoru. null = za kamerou. */
export function projector(c: ClipCamera, aspect: number): (q: P3) => P2 | null {
  const { right, up, forward } = cameraAxes(c);
  const flat = isFlat(c);
  const far = eyeDistance(c);
  return (q) => {
    const d = plus(q, c.target, -1);
    const depth = far + dot(d, forward);
    if (!flat && depth <= 1) return null;
    const k = flat ? 1 : far / depth;
    return [(dot(d, right) * k) / (c.halfH * aspect), (dot(d, up) * k) / c.halfH];
  };
}
/** Posune kameru tak, aby bod `q` ležel v obraze přesně na místě `at`. */
export function lockPoint(c: ClipCamera, q: P3, at: P2, aspect: number): ClipCamera {
  const { right, up } = cameraAxes(c);
  return {
    ...c,
    target: plus(plus(q, right, -at[0] * c.halfH * aspect), up, -at[1] * c.halfH),
  };
}

// ---- kresba

/** Skupiny kresby v pořadí, v jakém vznikají. */
export const INK_GROUPS = ['axes', 'structure', 'labels', 'frame', 'others'] as const;
export type InkGroup = (typeof INK_GROUPS)[number];
/** Čára nebo text v souřadnicích projektu v rovině podlahy přízemí. */
export type InkItem =
  | { kind: 'path'; pts: P2[]; stroke: DrawingStroke; closed: boolean; fill: boolean; mm: number }
  | {
      kind: 'text';
      at: P2;
      text: string;
      mm: number;
      angle: number;
      anchor: 'start' | 'middle' | 'end';
      bold: boolean;
    };
/** Totéž v bodech obrazu. */
export type ScreenItem =
  | {
      kind: 'path';
      pts: P2[];
      stroke: DrawingStroke;
      closed: boolean;
      fill: boolean;
      alpha: number;
      pxPerMm: number;
    }
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      size: number;
      angle: number;
      anchor: 'start' | 'middle' | 'end';
      bold: boolean;
      alpha: number;
    };

const span = (pts: readonly P2[]) =>
  pts.slice(1).reduce((n, q, i) => n + Math.hypot(q[0] - pts[i]![0], q[1] - pts[i]![1]), 0);
/** Začátek čáry po zvolenou délku. */
function partOf(pts: readonly P2[], length: number): P2[] {
  const out: P2[] = [pts[0]!];
  let left = length;
  for (let i = 1; i < pts.length && left > 0; i++) {
    const [a, b] = [pts[i - 1]!, pts[i]!];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = d ? Math.min(1, left / d) : 1;
    out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    left -= d;
  }
  return out;
}
const PAPER_GAP = 30;
/** Kratší stěny vlastní osu nedostanou. */
const AXIS_MIN_MM = 1500;
const AXIS_STEP_MM = 250;
/** Osy stěn přízemí: svislé s čísly, vodorovné s písmeny. Šikmé stěny osu v síti nemají. */
function axisInk(p: Project, floorId: string, scale: number, drawn: readonly P2[]): InkItem[] {
  const floor = Object.values(p.floors).find((f) => f.id === floorId);
  const walls = Object.values(p.walls)
    .filter((w) => w.floorId === floorId)
    .map((w) =>
      [w.startNode, w.endNode].map((n) => applyPlacement(p.wallNodes[n]!, floor!.placement)),
    )
    .filter(([a, b]) => Math.hypot(a!.x - b!.x, a!.y - b!.y) >= AXIS_MIN_MM);
  if (!walls.length || !drawn.length) return [];
  // kolečka os leží až za kótami
  const [xs, ys] = [drawn.map((q) => q[0]), drawn.map((q) => q[1])];
  const r = 4 * scale;
  const [x0, x1] = [Math.min(...xs) - r, Math.max(...xs) + r];
  const [y0, y1] = [Math.min(...ys) - r, Math.max(...ys) + r];
  return (['x', 'y'] as const).flatMap((axis) => {
    const at = walls
      .filter(([a, b]) => Math.abs(a![axis] - b![axis]) < 1)
      .map(([a]) => a![axis])
      .sort((a, b) => a - b)
      .filter((v, i, list) => !i || v - list[i - 1]! >= AXIS_STEP_MM);
    return at.flatMap((v, i): InkItem[] => {
      const pts: P2[] =
        axis === 'x'
          ? [
              [v, y1],
              [v, y0],
            ]
          : [
              [x0, v],
              [x1, v],
            ];
      const c: P2 = axis === 'x' ? [v, y0 - r] : [x0 - r, v];
      const ring = Array.from({ length: 25 }, (_, k): P2 => [
        c[0] + r * Math.cos((k * Math.PI) / 12),
        c[1] + r * Math.sin((k * Math.PI) / 12),
      ]);
      return [
        { kind: 'path', pts, stroke: 'hidden', closed: false, fill: false, mm: scale },
        { kind: 'path', pts: ring, stroke: 'symbol', closed: true, fill: false, mm: scale },
        {
          ...{ kind: 'text', at: [c[0], c[1] + 1.3 * scale], mm: 3.5 * scale, angle: 0 },
          ...{ anchor: 'middle', bold: false },
          text: axis === 'x' ? String(i + 1) : String.fromCharCode(65 + (i % 26)),
        },
      ];
    });
  });
}
/** Prvek listu v souřadnicích projektu; `mm` je kolik mm stavby připadá na mm papíru. */
function toInk(i: DrawingItem, model: (x: number, y: number) => P2, mm: number): InkItem {
  if (i.kind === 'text')
    return {
      ...{ kind: 'text', at: model(i.x, i.y), text: i.text, mm: i.size * mm, angle: i.angle },
      ...{ anchor: i.anchor, bold: !!i.bold },
    };
  const pts: P2[] =
    i.kind === 'line'
      ? i.pts
      : i.kind === 'rect'
        ? [
            [i.x, i.y],
            [i.x + i.w, i.y],
            [i.x + i.w, i.y + i.h],
            [i.x, i.y + i.h],
          ]
        : Array.from({ length: 24 }, (_, k) => [
            i.x + i.r * Math.cos((k * Math.PI) / 12),
            i.y + i.r * Math.sin((k * Math.PI) / 12),
          ]);
  const closed = i.kind !== 'line' || !!i.closed;
  const all = closed && pts.length ? [...pts, pts[0]!] : pts;
  return {
    ...{ kind: 'path', pts: all.map(([x, y]) => model(x, y)), stroke: i.stroke },
    ...{ closed, fill: !!i.fill, mm },
  };
}

// ---- scéna

interface Box3 {
  min: P3;
  max: P3;
}
const corners = ({ min, max }: Box3): P3[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [
    i & 1 ? max[0] : min[0],
    i & 2 ? max[1] : min[1],
    i & 4 ? max[2] : min[2],
  ]);
/** Okolí domu kameru neoddaluje. */
const AROUND = new Set(['ground', 'neighbour', 'paving', 'fence', 'plant']);
function houseBox(scene: VisualScene): Box3 | null {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const x of scene.patches) {
    if (AROUND.has(x.type)) continue;
    for (let i = 0; i < x.positions.length; i++) {
      // plochy mají výšku uprostřed, projekt ji má poslední
      const k = [0, 2, 1][i % 3]!;
      min[k] = Math.min(min[k]!, x.positions[i]!);
      max[k] = Math.max(max[k]!, x.positions[i]!);
    }
  }
  return min[0]! < max[0]! ? { min: min as unknown as P3, max: [max[0]!, max[1]!, max[2]!] } : null;
}
/** Nejmenší výřez, ve kterém všechny body leží v mezích. */
function fit(
  make: (halfH: number) => ClipCamera[],
  points: readonly P3[],
  aspect: number,
  limit: number,
) {
  for (let halfH = 500; halfH < 1e6; halfH *= 1.03) {
    const ok = make(halfH).every((c) => {
      const at = projector(c, aspect);
      return points.every((q) => {
        const v = at(q);
        return v && Math.abs(v[0]) <= limit && Math.abs(v[1]) <= limit;
      });
    });
    if (ok) return halfH;
  }
  return 1e6;
}
const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** Podíl úseku a až b, plynulý na obou koncích. */
const ease = (t: number, a = 0, b = 1) => {
  const k = clamp((t - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mix3 = (a: P3, b: P3, k: number): P3 => [
  ...([mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)] as const),
];

const START_YAW = -32;
/** Nízký pohled, aby byl vidět obzor. */
const VIEW = { pitchDeg: 13, fovDeg: 36 };
/** Oblet je aspoň takhle dlouhý, i když je strana s okny blízko. */
const ORBIT_MIN_DEG = 60;
const DUSK_DEG = 35;
const BUILD_DEG = 60;
const DUSK_SUN_DEG = -2;
const DUSK_EXPOSURE = 2.4;
const FADE_S = 0.25;
const TITLE_S = 0.5;
const EYE_MM = 1600;
const WALK_ROOMS = 3;
/** Kolik obrazu smí dům zabrat; dole zbývá místo na titulek. */
const LIMIT = 0.8;

/** První okamžik po `from`, kdy je Slunce pod obzorem; v polárním dni o 8 hodin později. */
function duskAfter(p: Project, from: number) {
  const step = 5 * 60_000;
  for (let t = from; t < from + 24 * 3_600_000; t += step)
    if (projectSun(p, t).elevationDeg <= DUSK_SUN_DEG) return t;
  return from + 8 * 3_600_000;
}
/** Odkud se dívat do místnosti: od nejvzdálenějšího rohu ke středu. */
function roomCameras(p: Project): ClipCamera[] {
  const saved = (p.visual?.views ?? []).filter((v) => v.kind === 'walk');
  const look = (eye: P3, to: P3, fovDeg: number): ClipCamera => {
    const d = plus(to, eye, -1);
    const pitchDeg = -Math.atan2(d[2], Math.hypot(d[0], d[1])) / rad;
    const c = { yawDeg: Math.atan2(d[0], -d[1]) / rad, pitchDeg, fovDeg };
    const halfH = 1000 * Math.tan((fovDeg * rad) / 2);
    return {
      ...c,
      halfH,
      target: plus(eye, cameraAxes({ ...c, halfH, target: eye }).forward, 1000),
    };
  };
  if (saved.length)
    return saved.map((v) =>
      look(
        [v.position.x, v.position.y, v.position.z],
        [v.target.x, v.target.y, v.target.z],
        v.fovDeg,
      ),
    );
  const rooms = p.floorOrder.flatMap((id) =>
    resolveFloorRooms(p, id).rooms.flatMap((r) => {
      if (!r.polygon?.length) return [];
      const pts = r.polygon.map((q) => applyPlacement(q, p.floors[id]!.placement));
      const n = pts.length;
      const c = {
        x: pts.reduce((s, q) => s + q.x, 0) / n,
        y: pts.reduce((s, q) => s + q.y, 0) / n,
      };
      const size = (q: { x: number; y: number }) => Math.hypot(q.x - c.x, q.y - c.y);
      const corner = pts.reduce((a, b) => (size(b) > size(a) ? b : a));
      return [{ c, corner, z: p.floors[id]!.elevationMm, size: size(corner) }];
    }),
  );
  return rooms
    .sort((a, b) => b.size - a.size)
    .slice(0, WALK_ROOMS)
    .map(({ c, corner, z }) =>
      look(
        [mix(c.x, corner.x, 0.7), mix(c.y, corner.y, 0.7), z + EYE_MM],
        [mix(c.x, corner.x, -0.5), mix(c.y, corner.y, -0.5), z + EYE_MM - 300],
        65,
      ),
    );
}

/** Směr pohledu, ze kterého je vidět nejvíc skla; večer se tak dívá na rozsvícená okna. */
function windowYaw(scene: VisualScene, centre: P3): number | null {
  const sides: { n: P2; area: number }[] = [];
  for (const { type, positions: q, normals } of scene.patches) {
    if (type !== 'glass') continue;
    for (let i = 0; i < q.length; i += 9) {
      const n: P2 = [normals[i]!, normals[i + 2]!];
      // sklo má dva líce, počítá se ten ven z domu
      if (n[0] * (q[i]! - centre[0]) + n[1] * (q[i + 2]! - centre[1]) <= 0) continue;
      const [u, v] = [3, 6].map((k) => [0, 1, 2].map((a) => q[i + k + a]! - q[i + a]!));
      const cross = [1, 2, 0].map((a, k) => {
        const b = (a + 1) % 3;
        return k >= 0 ? u![a]! * v![b]! - u![b]! * v![a]! : 0;
      });
      sides.push({ n, area: Math.hypot(...cross) / 2 });
    }
  }
  if (!sides.length) return null;
  const seen = (yaw: number) => {
    const [x, y] = [-Math.sin(yaw * rad), Math.cos(yaw * rad)];
    return sides.reduce((a, s) => a + s.area * Math.max(0, s.n[0] * x + s.n[1] * y) ** 2, 0);
  };
  // šikmý pohled ukáže i druhou stěnu, proto se zkouší natočení mimo osy
  const list = Array.from({ length: 24 }, (_, i) => i * 15 + 7.5);
  return list.reduce((a, b) => (seen(b) > seen(a) ? b : a));
}
/** O kolik se oblet otočí, aby soumrak skončil na straně s okny. */
function orbitTurn(end: number | null) {
  if (end === null) return 130;
  const turn = ((((end - DUSK_DEG - START_YAW) % 360) + 540) % 360) - 180;
  return Math.abs(turn) >= ORBIT_MIN_DEG ? turn : turn - 360 * (Math.sign(turn) || 1);
}

export interface PresentationFrame {
  index: number;
  timeS: number;
  sceneId: string;
  kind: PresentationScene;
  camera: ClipCamera;
  /** Okamžik pro Slunce a oblohu. */
  utcMs: number;
  /** Svítidla z návrhu, 0 až 1. */
  lamps: number;
  /** Násobek expozice; večer se obraz zesvětlí, jako když si oko zvykne. */
  exposure: number;
  /** Jak vysoko dům vyrostl z půdorysu, 0 až 1. */
  grow: number;
  /** Poslední hotový krok stavby; null = celý dům. */
  built: string | null;
  /** Kolik z každé skupiny kresby je nakresleno a jak je vidět. */
  ink: Record<InkGroup, { drawn: number; alpha: number }>;
  /** Krytí 3D domu přes papír. */
  house: number;
  /** Ztmavení na střihu mezi scénami, které na sebe nenavazují. */
  dip: number;
  title: { text: string; alpha: number } | null;
}
export interface PresentationClip {
  /** Revize scény, ze které je celý klip. */
  revision: string;
  width: number;
  height: number;
  fps: number;
  total: number;
  durationS: number;
  scenes: { id: string; kind: PresentationScene; start: number; frames: number }[];
  /** Roh domu, který při přechodu do 3D v obraze stojí. */
  corner: P3;
  scene: VisualScene;
  timeline: BuildTimeline;
  ink: Record<InkGroup, InkItem[]>;
  /** Výška podlahy přízemí, ve které leží kresba. */
  planeMm: number;
  frame: (index: number) => PresentationFrame;
}
/** Kopie projektu bez jmen místností, názvu a poznámek. Ostatní osobní údaje hlídá sada výkresů. */
export function withoutNames(p: Project): Project {
  const rooms = Object.fromEntries(
    Object.values(p.rooms).map((r, i) => [r.id, { ...r, name: String(i + 1) }]),
  );
  return {
    ...{ ...p, name: '', rooms },
    ...(p.drawings && { drawings: { ...p.drawings, notes: [] } }),
  };
}

const NO_INK = { drawn: 0, alpha: 0 };
const FULL = { drawn: 1, alpha: 1 };
/** null = není co ukázat: projekt nemá stěny ani půdorys. */
export function presentationClip(
  p: Project,
  o: Presentation,
  set: BuildingSet,
  now = Date.now(),
): PresentationClip | null {
  const { width, height } = presentationSize(o);
  const aspect = width / height;
  const scene = visualScene(p);
  const box = houseBox(scene);
  const main = set.sheets.find((s) => s.kind === 'floor' && s.views.length);
  const view = main?.views[0];
  const ground = p.floorOrder.find((id) => Object.values(p.walls).some((w) => w.floorId === id));
  if (!box || !main || !view || !ground) return null;

  // ---- kresba
  const m = view.toModel;
  const model = (x: number, y: number): P2 => [
    m.cx + (x - m.ox) * m.scale,
    m.cy + (y - m.oy) * m.scale,
  ];
  const own = new Set(view.items);
  const ink: Record<InkGroup, InkItem[]> = {
    axes: [],
    structure: view.items
      .filter((i) => i.layer === 'walls' || i.layer === 'openings')
      .map((i) => toInk(i, model, m.scale)),
    labels: view.items
      .filter((i) => i.layer !== 'walls' && i.layer !== 'openings')
      .map((i) => toInk(i, model, m.scale)),
    frame: main.items.filter((i) => !own.has(i)).map((i) => toInk(i, model, m.scale)),
    others: [],
  };
  const ends = (list: readonly InkItem[]) =>
    list.flatMap((i) => (i.kind === 'path' ? i.pts : [i.at]));
  ink.axes = axisInk(p, ground, m.scale, ends([...ink.structure, ...ink.labels]));
  const sheets = [main, ...set.sheets.filter((s) => s !== main)];
  const columns = aspect > 1 ? 3 : 2;
  const paper = (s: SetSheet, i: number): [P2, P2] => {
    const [x, y] = [
      (i % columns) * (main.width + PAPER_GAP),
      Math.floor(i / columns) * (main.height + PAPER_GAP),
    ];
    return [
      [x, y],
      [x + s.width, y + s.height],
    ];
  };
  sheets.forEach((s, i) => {
    if (!i) return;
    const [[x, y]] = paper(s, i);
    ink.others.push(...s.items.map((v) => toInk(v, (a, b) => model(a + x, b + y), m.scale)));
  });
  const planeMm = p.floors[ground]!.elevationMm;

  // ---- kamery
  const flat = (points: readonly P2[], limit: number, lift: number): ClipCamera => {
    const [xs, ys] = [points.map((q) => q[0]), points.map((q) => q[1])];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const halfH = Math.max((y1 - y0) / 2, (x1 - x0) / 2 / aspect) / limit;
    // kresba sedí výš, dole je titulek
    const target: P3 = [(x0 + x1) / 2, (y0 + y1) / 2 + halfH * lift, planeMm];
    return { target, yawDeg: 0, pitchDeg: 90, halfH, fovDeg: 0 };
  };
  const plan = flat(ends([...ink.axes, ...ink.structure, ...ink.labels]), 0.84, 0.08);
  const board = flat(
    sheets.flatMap((s, i) => paper(s, i).map(([x, y]) => model(x, y))),
    0.8,
    0.14,
  );
  const points = corners(box);
  const centre: P3 = [
    ...([0, 1, 2].map((i) => (box.min[i]! + box.max[i]!) / 2) as [number, number, number]),
  ];
  const outline = ink.structure.flatMap((i) => (i.kind === 'path' ? i.pts : []));
  const corner: P3 = [
    ...([Math.min(...outline.map((q) => q[0])), Math.max(...outline.map((q) => q[1]))] as const),
    planeMm,
  ];
  const anchor = projector(plan, aspect)(corner)!;
  const tilted = (halfH: number) =>
    lockPoint({ ...VIEW, target: corner, yawDeg: START_YAW, halfH }, corner, anchor, aspect);
  const risen = tilted(fit((h) => [tilted(h)], points, aspect, 0.9));
  const around = (yawDeg: number, halfH: number): ClipCamera => ({
    ...{ ...VIEW, target: centre, yawDeg, halfH },
  });
  const turns = Array.from({ length: 12 }, (_, i) => i * 30);
  const far = fit((h) => turns.map((y) => around(y, h)), points, aspect, LIMIT);
  const rooms = roomCameras(p);
  const orbit = orbitTurn(windowYaw(scene, centre));

  // ---- osa
  const { starts, total } = presentationFrames(o);
  const at = o.at !== null ? Date.parse(o.at) : Date.UTC(new Date(now).getUTCFullYear(), 5, 21, 13);
  const dusk = duskAfter(p, at);
  const timeline = buildTimeline(p);
  const steps = timeline.rows.filter((r) => Object.keys(r.parts).length);
  /** Stav na začátku scény podle předchozích: natočení, denní doba a jestli už byly kóty. */
  const states = o.scenes.map((s, i) => {
    let yaw = START_YAW;
    for (const q of o.scenes.slice(0, i))
      yaw +=
        q.kind === 'orbit'
          ? orbit
          : q.kind === 'dusk'
            ? DUSK_DEG
            : q.kind === 'build'
              ? BUILD_DEG
              : 0;
    const before = o.scenes.slice(0, i).map((q) => q.kind);
    const last = before.at(-1);
    const outside = last === 'orbit' || last === 'dusk' || last === 'build';
    const follows =
      s.kind === 'rise' || s.kind === 'sheets'
        ? last === 'plan' || last === 'sheets'
        : s.kind === 'plan' || s.kind === 'walk'
          ? false
          : outside || (last === 'rise' && s.kind !== 'build');
    return {
      yaw,
      night: before.includes('dusk'),
      labels: before.includes('sheets'),
      follows,
      last,
    };
  });
  const frame = (index: number): PresentationFrame => {
    const i = Math.max(0, starts.filter((v) => v <= index).length - 1);
    const s = o.scenes[i]!;
    const count = (starts[i + 1] ?? total) - starts[i]!;
    const n = index - starts[i]!;
    // poslední snímek klipu ukazuje hotový stav, uvnitř klipu ho ukáže začátek další scény
    const t = clamp(n / Math.max(1, i === o.scenes.length - 1 ? count - 1 : count));
    const state = states[i]!;
    const lit = {
      ...{ utcMs: state.night ? dusk : at, lamps: state.night ? 1 : 0 },
      exposure: state.night ? DUSK_EXPOSURE : 1,
    };
    const inks: PresentationFrame['ink'] = {
      ...{ axes: NO_INK, structure: NO_INK, labels: NO_INK, frame: NO_INK, others: NO_INK },
    };
    let camera = plan;
    let house = 1;
    let grow = 1;
    let built: string | null = null;
    let text = s.title;
    const outside = (turn: number) => {
      const c = around(state.yaw + turn, far);
      if (state.last !== 'rise') return c;
      // po přechodu z půdorysu kamera plynule najde střed domu
      const k = ease(t, 0, 0.6);
      return {
        ...c,
        target: mix3(risen.target, c.target, k),
        halfH: mix(risen.halfH, c.halfH, k),
      };
    };
    switch (s.kind) {
      case 'plan':
        house = 0;
        inks.axes = { drawn: ease(t, 0, 0.35), alpha: 1 };
        inks.structure = { drawn: ease(t, 0.25, 0.92), alpha: 1 };
        break;
      case 'sheets': {
        house = 0;
        const out = ease(t, 0.42, 0.6) - ease(t, 0.82, 1);
        camera = {
          ...plan,
          target: mix3(plan.target, board.target, out),
          halfH: mix(plan.halfH, board.halfH, out),
        };
        inks.axes = inks.structure = FULL;
        inks.labels = { drawn: ease(t, 0, 0.4), alpha: 1 };
        inks.frame = inks.others = { drawn: 1, alpha: ease(t, 0.38, 0.5) * (1 - ease(t, 0.88, 1)) };
        break;
      }
      case 'rise': {
        const k = ease(t, 0.08, 1);
        camera = lockPoint(
          {
            target: corner,
            yawDeg: mix(0, START_YAW, k),
            pitchDeg: mix(90, VIEW.pitchDeg, k),
            halfH: mix(plan.halfH, risen.halfH, k),
            fovDeg: mix(0, VIEW.fovDeg, k),
          },
          ...([corner, anchor, aspect] as const),
        );
        house = ease(t, 0.12, 0.4);
        grow = ease(t, 0.25, 0.95);
        const alpha = 1 - ease(t, 0.45, 0.8);
        inks.axes = inks.structure = { drawn: 1, alpha };
        if (state.labels) inks.labels = { drawn: 1, alpha: 1 - ease(t, 0, 0.12) };
        break;
      }
      case 'build': {
        camera = outside(BUILD_DEG * t);
        const row = steps[Math.min(steps.length - 1, Math.floor(t * steps.length))];
        built = row?.step.id ?? null;
        if (row && text) text = `${text}: ${row.step.name}`;
        break;
      }
      case 'orbit':
        camera = outside(orbit * t);
        break;
      case 'dusk':
        camera = outside(DUSK_DEG * t);
        lit.utcMs = state.night ? dusk : Math.round(mix(at, dusk, ease(t, 0, 0.8)));
        lit.lamps = state.night ? 1 : ease(t, 0.55, 0.9);
        lit.exposure = state.night ? DUSK_EXPOSURE : mix(1, DUSK_EXPOSURE, ease(t, 0.4, 0.9));
        break;
      case 'walk': {
        const k = Math.min(rooms.length - 1, Math.floor(t * rooms.length));
        const room = rooms[k];
        if (!room) {
          camera = outside(0);
          break;
        }
        const u = t * rooms.length - k;
        // kamera stojí a rozhlíží se, takže neprojde stěnou
        const eye = eyeOf(room);
        const turned = { ...room, yawDeg: room.yawDeg + mix(-9, 9, ease(u)) };
        camera = { ...turned, target: plus(eye, cameraAxes(turned).forward, eyeDistance(turned)) };
        break;
      }
    }
    const [inS, leftS] = [n / o.fps, (count - 1 - n) / o.fps];
    const cut = !state.follows && i > 0 ? 1 - clamp(inS / FADE_S) : 0;
    const next = states[i + 1];
    const end = next && !next.follows ? 1 - clamp(leftS / FADE_S) : 0;
    const shown = Math.min(i ? ease(inS / TITLE_S) : 1, next ? ease(leftS / TITLE_S) : 1);
    return {
      ...{ index, timeS: index / o.fps, sceneId: s.id, kind: s.kind, camera, ...lit, grow, built },
      ...{ ink: inks, house, dip: Math.max(cut, end) },
      title: text ? { text, alpha: shown } : null,
    };
  };
  return {
    ...{ revision: sceneRevision(p), width, height, fps: o.fps, total, durationS: total / o.fps },
    scenes: o.scenes.map((s, i) => ({
      ...{
        id: s.id,
        kind: s.kind,
        start: starts[i]!,
        frames: (starts[i + 1] ?? total) - starts[i]!,
      },
    })),
    ...{ corner, scene, timeline, ink, planeMm, frame },
  };
}

/** Kresba jednoho snímku v bodech obrazu. */
export function frameInk(clip: PresentationClip, f: PresentationFrame): ScreenItem[] {
  const at = projector(f.camera, clip.width / clip.height);
  const pxPerMm = clip.height / 2 / f.camera.halfH;
  const place = ([x, y]: P2): P2 | null => {
    const q = at([x, y, clip.planeMm]);
    return q && [((q[0] + 1) * clip.width) / 2, ((1 - q[1]) * clip.height) / 2];
  };
  const upright = f.camera.pitchDeg > 89;
  return INK_GROUPS.flatMap((g) => {
    const { drawn, alpha } = f.ink[g];
    if (drawn <= 0 || alpha <= 0) return [];
    const items = clip.ink[g];
    const all = items.reduce((n, i) => n + (i.kind === 'path' ? span(i.pts) : 0), 0);
    let left = drawn >= 1 ? Infinity : all * drawn;
    return items.flatMap((i): ScreenItem[] => {
      if (left <= 0) return [];
      if (i.kind === 'text') {
        const q = upright && place(i.at);
        return q
          ? [
              {
                ...{ kind: 'text', x: q[0], y: q[1], text: i.text, size: i.mm * pxPerMm, alpha },
                ...{ angle: i.angle, anchor: i.anchor, bold: i.bold },
              },
            ]
          : [];
      }
      const length = span(i.pts);
      const whole = left >= length;
      const pts = (whole ? i.pts : partOf(i.pts, left)).map(place);
      left -= length;
      if (pts.some((q) => !q)) return [];
      return [
        {
          ...{ kind: 'path', pts: pts as P2[], stroke: i.stroke, closed: whole && i.closed },
          ...{ fill: whole && i.fill, alpha, pxPerMm: i.mm * pxPerMm },
        },
      ];
    });
  });
}

/** Titulek se nesmí dotknout okrajů, které televize a telefon zakrývají. */
export const TITLE_SAFE = { side: 0.05, top: 0.05, bottom: 0.08 };
export interface TitleBox {
  lines: string[];
  size: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Nejvýš dva řádky vlevo dole uvnitř bezpečných okrajů; dlouhý titulek se zmenší. */
export function titleBox(
  text: string,
  width: number,
  height: number,
  measure: (text: string, size: number) => number,
): TitleBox {
  const pad = (size: number) => size * 0.5;
  const room = width * (1 - 2 * TITLE_SAFE.side);
  const wrap = (size: number) => {
    const lines: string[] = [];
    for (const word of text.split(/\s+/)) {
      const line = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && measure(line, size) <= room - 2 * pad(size))
        lines[lines.length - 1] = line;
      else lines.push(word);
    }
    return lines;
  };
  let size = Math.min(width, height) * 0.052;
  let lines = wrap(size);
  const fits = () =>
    lines.length <= 2 && lines.every((l) => measure(l, size) <= room - 2 * pad(size));
  while (!fits() && size > 4) {
    size *= 0.92;
    lines = wrap(size);
  }
  const w = Math.max(...lines.map((l) => measure(l, size))) + 2 * pad(size);
  const h = lines.length * size * 1.25 + pad(size);
  return {
    ...{ lines, size, w, h, x: width * TITLE_SAFE.side },
    y: height * (1 - TITLE_SAFE.bottom) - h,
  };
}
