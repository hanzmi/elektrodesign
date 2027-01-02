import type { Id, Point, Project } from '@ed/core';
import {
  type ConductorProfile,
  type EarthClampBody,
  type EarthJoint,
  conductorProfile,
  earthingNetwork,
  lapBearer,
  protectedMm,
  protectionNames,
} from '@ed/services';
import type { SetEarthClamps } from '@ed/services';
import { type EarthLeadInfo, earthLeads } from './earthing-leads';

/**
 * Zvětšený detail spoje v mm: nárys (y dolů, výška nahoru) a půdorys pod ním. Vodorovně je x = 0
 * začátek přesahu. Stejné tvary a kóty kreslí obrazovka i montážní list.
 */
export type ClampRole =
  /** Vodič, který ve spoji končí nebo jím prochází. */
  | 'base'
  /** Vodič, jehož díl nese přesah. */
  | 'over'
  /** Svislá část vývodu. */
  | 'bare'
  | 'insulated'
  | 'unset'
  | 'contact'
  | 'sleeve'
  | 'guard'
  | 'clamp'
  | 'missing'
  /** Svorka bez zadané polohy. */
  | 'loose'
  | 'protect';
export interface ClampShape {
  id: string;
  view: 'front' | 'top';
  role: ClampRole;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Písmeno svorky nebo pořadí části vývodu. */
  mark?: string;
  /** Vodič nebo výrobek k popisku. */
  text?: string;
  mm?: number;
}
export interface ClampDim {
  id: string;
  /** Řada kót pod nárysem, 0 = nejblíž. */
  row: 0 | 1 | 2;
  x0: number;
  x1: number;
  mm: number;
  /** Přesah těla mimo souběh nebo překryv. */
  wrong?: boolean;
  /** Kóta jde změnit. */
  edit: boolean;
}
export interface ClampDrawing {
  layout: 'along' | 'across';
  shapes: ClampShape[];
  dims: ClampDim[];
  /** Vodorovný rozsah a úroveň y, pod kterou jsou kóty. */
  x0: number;
  x1: number;
  front: { y0: number; y1: number };
  top: { y0: number; y1: number };
  /** Co je jen schematické, protože údaj chybí nebo se neměří. */
  schematic: ('profile' | 'lap' | 'length' | 'axis' | 'vertical')[];
  lead: EarthLeadInfo | null;
}

/** Rozměry, které se kreslí jen tvarem; do kót ani výpočtu nejdou. */
const DRAWN: ConductorProfile = { shape: 'strip', widthMm: 30, heightMm: 4 };
const LAP = 200;
const CLAMP = 40;
const JAW = 7;
const RISE = 150;

export function clampDrawing(p: Project, nodeId: Id): ClampDrawing | null {
  const net = earthingNetwork(p);
  const j = net.joints.find((x) => x.nodeId === nodeId);
  if (!j) return null;
  const path = net.leads.find((x) => x.startNodeId === nodeId);
  const lead = (path && earthLeads(p).find((x) => x.lead.id === path.id)) ?? null;
  const edge = (id: Id) => net.edges.find((e) => e.id === id)!;
  const over = edge(lapBearer(p, nodeId).edgeIds[0] ?? j.edgeIds.at(-1)!);
  const base = edge(j.edgeIds.find((e) => e !== over.id) ?? over.id);
  const schematic = new Set<ClampDrawing['schematic'][number]>();
  const profile = (m: string | null) => {
    const v = conductorProfile(m);
    if (!v) schematic.add('profile');
    return v ?? DRAWN;
  };
  const [b, o] = [profile(base.material), profile(over.material)];
  const along = j.clamps.layout === 'along';
  if (along && !j.clamps.lapMm) schematic.add('lap');
  const lap = along ? j.clamps.lapMm || LAP : 0;
  const tail = Math.max(70, lap * 0.35);
  const rises = !!lead?.sections.length && riseOf(p, path!.edges[0]!.id) > 1;
  const [x0, x1] = [-tail, lap + tail];
  const top = b.heightMm + o.heightMm;
  const shapes: ClampShape[] = [];
  const box = (
    view: ClampShape['view'],
    role: ClampRole,
    id: string,
    [ax, ay, bx, by]: [number, number, number, number],
    more: Pick<ClampShape, 'mark' | 'text' | 'mm'> = {},
  ) => shapes.push({ id: `${view}:${id}`, view, role, x0: ax, y0: ay, x1: bx, y1: by, ...more });

  const material = (m: string | null) => ({ text: m ?? '?' });
  // ---- nárys: spodní vodič od y = 0 nahoru, druhý leží na něm
  const splice = j.kind === 'splice';
  const ends = splice || j.kind === 'transition' || j.kind === 'rod';
  const baseEnd = along ? (ends ? lap : x1) : ends ? 0 : x1;
  box('front', 'base', 'base', [x0, -b.heightMm, baseEnd, 0], material(base.material));
  const far = rises ? lap : x1;
  if (along) {
    box('front', 'over', 'over', [0, -top, far, -b.heightMm], material(over.material));
  } else if (ends && !rises) {
    box('front', 'over', 'over', [0, -o.heightMm, x1, 0], material(over.material));
  } else if (!rises) {
    // vodič napříč je vidět v řezu
    box('front', 'over', 'over', [-o.widthMm / 2, -top, o.widthMm / 2, -b.heightMm], {
      ...material(over.material),
    });
  }

  // ---- půdorys
  const depth = Math.max(b.widthMm, o.widthMm);
  box('top', 'base', 'base', [x0, -b.widthMm / 2, baseEnd, b.widthMm / 2], material(base.material));
  if (along || (ends && !rises))
    box('top', 'over', 'over', [0, -o.widthMm / 2, along ? far : x1, o.widthMm / 2], {
      ...material(over.material),
    });
  else {
    const reach = depth / 2 + 60;
    const both = j.kind === 'cross' || j.kind === 'multi';
    if (rises) box('top', 'over', 'over', [0, -o.widthMm / 2, o.heightMm, o.widthMm / 2]);
    else
      box('top', 'over', 'over', [-o.widthMm / 2, both ? -reach : 0, o.widthMm / 2, reach], {
        ...material(over.material),
      });
  }

  // ---- svislá část vývodu: délky jsou v popisu, výška je jen schéma
  if (rises) {
    schematic.add('vertical');
    const foot = -b.heightMm;
    const parts = lead!.sections;
    const step = RISE / parts.length;
    const total = lead!.axisMm || 1;
    parts.forEach((s, i) => {
      const from = foot - step * i;
      const w = profile(s.material).heightMm;
      box('front', s.finish ?? 'unset', `lead:${i}`, [lap, from - step, lap + w, from], {
        ...{ mark: String(i + 1), text: s.material ?? '?', mm: s.mm },
      });
    });
    const w = o.heightMm;
    for (const v of lead!.lead.items) {
      if (v.lengthMm === null || (v.kind !== 'sleeve' && v.kind !== 'guard')) continue;
      const y = (mm: number) => foot - RISE * Math.max(0, Math.min(1, mm / total));
      box(
        'front',
        v.kind,
        `item:${v.id}`,
        [lap - 6, y(v.fromMm + v.lengthMm), lap + w + 6, y(v.fromMm)],
        { text: v.name, mm: v.lengthMm },
      );
    }
    if (lead!.lead.stripMm)
      box('front', 'contact', 'contact', [lap - 2, foot - RISE - 14, lap + w + 2, foot - RISE], {
        mm: lead!.lead.stripMm,
      });
  }

  // ---- svorky
  const { bodies, lapMm } = j.clamps;
  if (along && bodies.some((x) => x.lengthMm === null)) schematic.add('length');
  if (along && bodies.some((x) => x.axisMm === null)) schematic.add('axis');
  bodies.forEach((x, i) => {
    const len = x.lengthMm ?? CLAMP;
    const at = along ? (x.axisMm ?? (lap * (2 * i + 1)) / (2 * bodies.length)) : 0;
    const role = !x.fitted ? 'missing' : along && x.axisMm === null ? 'loose' : 'clamp';
    const high = along || !rises ? top : b.heightMm;
    box('front', role, `clamp:${x.mark}`, [at - len / 2, -high - JAW, at + len / 2, JAW], {
      mark: x.mark,
    });
    box(
      'top',
      role,
      `clamp:${x.mark}`,
      [at - len / 2, -depth / 2 - JAW, at + len / 2, depth / 2 + JAW],
      {
        mark: x.mark,
      },
    );
  });

  // ---- ochrana hotového spoje
  const protection = j.detail?.protection;
  if (protection?.kind === 'product') {
    const known = protectedMm(j.detail);
    const more = known === null ? Math.max(12, tail * 0.3) : protection.overMm!;
    const [px0, px1] = along ? [-more, lap + more] : [-60, 60];
    const about = { text: protectionNames(j.detail), ...(known !== null && { mm: known }) };
    box('front', 'protect', 'protect', [px0, -top - JAW - 4, px1, JAW + 4], about);
    box('top', 'protect', 'protect', [px0, -depth / 2 - JAW - 4, px1, depth / 2 + JAW + 4], about);
  }

  const span = (view: ClampShape['view']) => {
    const own = shapes.filter((x) => x.view === view);
    return { y0: Math.min(...own.map((x) => x.y0)), y1: Math.max(...own.map((x) => x.y1)) };
  };
  return {
    layout: j.clamps.layout,
    shapes,
    dims: along ? dimsOf(j, bodies, lapMm) : [],
    x0: Math.min(x0, ...shapes.map((x) => x.x0)),
    x1: Math.max(x1, ...shapes.map((x) => x.x1)),
    ...{ front: span('front'), top: span('top') },
    schematic: [...schematic],
    lead,
  };
}
const riseOf = (p: Project, edgeId: Id) => {
  const e = p.routeEdges[edgeId]!;
  const z = (id: Id) =>
    (p.floors[p.routeNodes[id]!.floorId]?.elevationMm ?? 0) + p.routeNodes[id]!.zMm;
  return Math.abs(z(e.a) - z(e.b));
};

/** Kóty: krajní odstupy, těla a mezery; osy od začátku a rozteče; celý přesah. */
function dimsOf(j: EarthJoint, bodies: EarthClampBody[], lap: number | null): ClampDim[] {
  const out: ClampDim[] = [];
  const add = (id: string, row: ClampDim['row'], a: number, b: number, edit = true) =>
    out.push({
      ...{ id, row, x0: Math.min(a, b), x1: Math.max(a, b), mm: Math.abs(b - a), edit },
    });
  const wrong = (id: string, a: number, b: number) =>
    out.push({ id, row: 0, x0: a, x1: b, mm: b - a, wrong: true, edit: false });
  const placed = bodies
    .filter((x) => x.fitted && x.axisMm !== null)
    .sort((a, b) => a.axisMm! - b.axisMm!);
  placed.forEach((x, i) => {
    const prev = placed[i - 1];
    add(prev ? `step:${prev.mark}-${x.mark}` : `axis:${x.mark}`, 1, prev?.axisMm ?? 0, x.axisMm!);
    if (x.lengthMm === null) return;
    const [from, to] = [x.axisMm! - x.lengthMm / 2, x.axisMm! + x.lengthMm / 2];
    add(`body:${x.mark}`, 0, from, to, false);
    const left = prev ? prev.axisMm! + x.lengthMm / 2 : 0;
    if (from < left - 1e-6) wrong(prev ? `overlap:${x.mark}` : 'outStart', from, left);
    else if (from > left + 1e-6)
      add(prev ? `gap:${prev.mark}-${x.mark}` : `edge:${x.mark}:start`, 0, left, from);
    if (i === placed.length - 1 && lap) {
      if (to > lap + 1e-6) wrong('outEnd', lap, to);
      else if (to < lap - 1e-6) add(`edge:${x.mark}:end`, 0, to, lap);
    }
  });
  if (lap) add('lap', 2, 0, lap);
  return out;
}

/** Co se změní, když uživatel přepíše kótu; null = kóta měnit nejde. Osy ostatních svorek drží. */
export function clampDimEdit(
  j: EarthJoint,
  dimId: string,
  mm: number,
): Pick<SetEarthClamps, 'lapMm' | 'axes'> | null {
  if (dimId === 'lap') return { lapMm: mm };
  const body = (mark: string) => j.clamps.bodies.find((x) => x.mark === mark);
  const half = (j.detail?.clamp?.lengthMm ?? 0) / 2;
  const [what, about = '', side] = dimId.split(':');
  const [a, b] = about.split('-').map(body);
  if (!a) return null;
  const set = (mark: string, axis: number) => ({
    axes: { [mark]: Math.round(Math.max(0, axis) * 10) / 10 },
  });
  if (what === 'axis') return set(a.mark, mm);
  if (what === 'edge' && side === 'start') return set(a.mark, mm + half);
  if (what === 'edge' && j.clamps.lapMm !== null) return set(a.mark, j.clamps.lapMm - mm - half);
  if (!b || a.axisMm === null) return null;
  if (what === 'step') return set(b.mark, a.axisMm + mm);
  return what === 'gap' ? set(b.mark, a.axisMm + mm + 2 * half) : null;
}

/** Šrafy obdélníku; každý díl má svůj směr, aby šel rozeznat i černobíle. */
export function hatchLines(
  r: Pick<ClampShape, 'x0' | 'y0' | 'x1' | 'y1'>,
  dir: 1 | -1,
  step: number,
): [Point, Point][] {
  const out: [Point, Point][] = [];
  const h = r.y1 - r.y0;
  for (let x = r.x0 - h + step; x < r.x1; x += step) {
    // úsečka zleva zdola doprava nahoru, u opačného směru zrcadlově
    const from = Math.max(r.x0, x);
    const to = Math.min(r.x1, x + h);
    if (to - from < 1e-6) continue;
    const y = (v: number) => (dir > 0 ? r.y1 - (v - x) : r.y0 + (v - x));
    out.push([
      { x: from, y: y(from) },
      { x: to, y: y(to) },
    ]);
  }
  return out;
}
