import type { Masonry, Opening, Project, Wall } from '@ed/core';
import { openingWallSpan } from './opening';

type Hole = { id?: string; floorMm?: number } & Pick<
  Opening,
  'offsetMm' | 'widthMm' | 'sillMm' | 'heightMm' | 'kind' | 'swing'
>;
type Box = { x: number; y: number; w: number; h: number };
// PORFIX AKU, produktové listy, str. 2. Osy jsou odvozené ze symetrie modulu 250 mm.
export function akuProfile(m: Pick<Masonry, 'length' | 'height' | 'depth' | 'name'>) {
  if (m.length !== 248 || m.height !== 249) return;
  const d = m.depth;
  const p20 =
    [100, 125, 150, 175, 199, 248, 299].includes(d) &&
    m.name === `PORFIX AKU P20/1,8 ${d >= 199 ? 'PDK' : 'PD'} ${d}`;
  const p15 =
    [150, 175, 199].includes(d) &&
    m.name === `PORFIX AKU P15/1,4 ${d === 150 ? 'PD' : 'PDK'}-L ${d}`;
  if (p20 || p15) return { diameter: d === 100 ? 33 : 40, paired: d < 248 };
}
export type BlockPiece = Box & {
  channels?: number[];
  cutLeft?: number;
  row: number;
  notches: Box[];
  full: boolean;
};
const round = (n: number) => Math.round(n * 100) / 100;
function overlap(a: Box, b: Box) {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  const w = round(Math.min(a.x + a.w, b.x + b.w) - x),
    h = round(Math.min(a.y + a.h, b.y + b.h) - y);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
// Oddělí samostatné díly. Rohový výřez zůstává součástí jednoho kusu.
function split(box: Box, holes: Box[]): Box[] {
  for (const o of holes) {
    const c = overlap(box, o);
    if (!c) continue;
    if (c.h === box.h || c.w === box.w) {
      const parts =
        c.h === box.h
          ? [
              { ...box, w: round(c.x - box.x) },
              { ...box, x: round(c.x + c.w), w: round(box.x + box.w - c.x - c.w) },
            ]
          : [
              { ...box, h: round(c.y - box.y) },
              { ...box, y: round(c.y + c.h), h: round(box.y + box.h - c.y - c.h) },
            ];
      return parts.filter((p) => p.w > 0 && p.h > 0).flatMap((p) => split(p, holes));
    }
  }
  return [box];
}

type Corner = { extension?: number; half: number; oddThrough: boolean };
type Corners = {
  branches?: {
    center: number;
    depth: number;
    odd: boolean;
    rise: number;
    ring?: number | undefined;
  }[];
  fixed?: Partial<Record<'left' | 'right', number>>;
  left?: Corner | undefined;
  right?: Corner | undefined;
};
function firstCourse(m: Masonry) {
  return round(m.base + (m.baseJoint ?? 0));
}
export function masonryCorners(
  project: Pick<Project, 'wallNodes' | 'walls'>,
  wall: Wall,
  m: Masonry,
) {
  const warnings: string[] = [];
  function through(x: number, y: number) {
    return Math.abs(Math.abs(x) - Math.abs(y)) < 1e-6 * Math.hypot(x, y)
      ? x * y > 0
      : Math.abs(x) > Math.abs(y);
  }
  const fixed: NonNullable<Corners['fixed']> = {};
  function end(side: 'left' | 'right') {
    const id = side === 'left' ? wall.startNode : wall.endNode;
    const mode = side === 'left' ? m.leftJoin : m.rightJoin;
    const label = side === 'left' ? 'Začátek' : 'Konec';
    const origin = project.wallNodes[id];
    const axis = project.wallNodes[side === 'left' ? wall.endNode : wall.startNode];
    if (!origin || !axis) return;
    const others = Object.values(project.walls).filter(
      (w) =>
        w.id !== wall.id && w.floorId === wall.floorId && (w.startNode === id || w.endNode === id),
    );
    // T-spoj může být rozdělen uzlem nebo ležet uvnitř průběžné stěny.
    const cross = Object.values(project.walls).filter((w) => {
      if (w.id === wall.id || w.floorId !== wall.floorId) return false;
      const p = project.wallNodes[w.startNode],
        q = project.wallNodes[w.endNode];
      if (!p || !q) return false;
      const x = q.x - p.x,
        y = q.y - p.y,
        len = Math.hypot(x, y);
      return (
        len > 0 &&
        Math.abs(x * (axis.x - origin.x) + y * (axis.y - origin.y)) <=
          1e-6 * len * Math.hypot(axis.x - origin.x, axis.y - origin.y) &&
        Math.abs(x * (origin.y - p.y) - y * (origin.x - p.x)) <= 0.01 * len &&
        (p.x - origin.x) * (q.x - origin.x) + (p.y - origin.y) * (q.y - origin.y) <= 0
      );
    });
    if (!cross.length && mode) {
      warnings.push(label + ' – chybí kolmá stěna, zkontrolujte napojení.');
      return;
    }
    const tee = cross.length === 2 || (cross.length === 1 && !others.includes(cross[0]!));
    const neighbor = cross[0];
    if (
      !tee &&
      neighbor &&
      neighbor.masonry?.[neighbor.startNode === id ? 'leftJoin' : 'rightJoin'] === 'butt'
    ) {
      if (!mode && !m[side]) {
        fixed[side] =
          (neighbor.type === 'exterior' ? neighbor.masonry.depth : neighbor.thicknessMm) -
          neighbor.thicknessMm / 2;
        return;
      }
      warnings.push(
        label +
          ' – sousední stěna končí na tupo. Pro průběžný roh nastavte Automaticky bez přesahu.',
      );
    }
    if ((mode || tee) && cross.length) {
      const other = cross[0]!;
      const half = other.thicknessMm / 2;
      if (
        cross.some(
          (w) =>
            w.thicknessMm !== other.thicknessMm ||
            (w.masonry?.depth !== other.masonry?.depth && !!w.masonry && !!other.masonry),
        )
      ) {
        warnings.push(label + ' – rozdílné skladby napojených úseků, zadejte přesah ručně.');
        return;
      }
      if (!mode && m[side]) return;
      if (mode !== 'bond') {
        fixed[side] = -half;
        return;
      }
      const depth =
        cross.find((w) => w.masonry)?.masonry?.depth ??
        (wall.type === 'exterior' &&
        other.type === 'exterior' &&
        wall.thicknessMm === other.thicknessMm
          ? m.depth
          : other.thicknessMm);
      if (!cross.some((w) => w.masonry))
        warnings.push(label + ' – ověřte tloušťku sousedního zdiva bez izolace. Chybí jeho plán.');
      if (
        other.masonry &&
        (other.masonry.height !== m.height ||
          other.masonry.bed !== m.bed ||
          firstCourse(other.masonry) !== firstCourse(m))
      )
        warnings.push(label + ' – nesouhlasí výšky řad sousední stěny.');
      return {
        half: depth / 2,
        extension: depth - half,
        oddThrough: through(axis.x - origin.x, axis.y - origin.y),
      };
    }
    if (!others.length) return;
    const skip = (reason: string): undefined => {
      warnings.push(
        (side === 'left' ? 'Začátek' : 'Konec') + ' bez automatické vazby – ' + reason + '.',
      );
    };
    const other = others[0]!;
    if (others.length !== 1 || wall.type === 'drywall' || other.type === 'drywall')
      return skip('nestandardní spoj');
    const n = other.masonry;
    if (m[side] || n?.[other.startNode === id ? 'left' : 'right']) return skip('ruční přesah');
    if (n && (firstCourse(m) !== firstCourse(n) || m.height !== n.height || m.bed !== n.bed))
      return skip('neshodné výšky řad');
    if (wall.heightMm - m.top !== other.heightMm - (n?.top ?? 0)) return skip('různá výška zdiva');

    function vector(w: Wall) {
      const a = project.wallNodes[w.startNode === id ? w.endNode : w.startNode];
      if (!origin || !a) return;
      const x = a.x - origin.x,
        y = a.y - origin.y,
        len = Math.hypot(x, y);
      if (len) return { x: x / len, y: y / len };
    }
    const a = vector(wall),
      b = vector(other);
    if (!a || !b || Math.abs(a.x * b.x + a.y * b.y) > 1e-6) return skip('nejde o pravý roh');
    if (!n) warnings.push('U sousední stěny bez plánu předpokládáme stejné řady.');
    // Vnější izolace je součástí půdorysu. Vnitřní líc zůstává na místě.
    const sameExterior =
      wall.type === 'exterior' &&
      other.type === 'exterior' &&
      wall.thicknessMm === other.thicknessMm;
    const depth = n?.depth ?? (sameExterior ? m.depth : other.thicknessMm);
    const insulated = other.type === 'exterior' && depth > 0 && depth < other.thicknessMm;
    if (!n && insulated)
      warnings.push('U sousední obvodové stěny bez plánu předpokládáme stejnou tloušťku zdiva.');
    if (!insulated && depth !== other.thicknessMm)
      warnings.push('Tloušťka sousední tvárnice nesedí s půdorysem.');
    // Stejná priorita po celé stěně, i při obrácení směru kreslení.
    const diff = Math.abs(a.x) - Math.abs(b.x);
    return {
      half: (insulated ? depth : other.thicknessMm) / 2,
      extension: insulated ? depth - other.thicknessMm / 2 : other.thicknessMm / 2,
      oddThrough: Math.abs(diff) < 1e-6 ? a.x * a.y > 0 : diff > 0,
    };
  }
  const left = end('left'),
    right = end('right');
  // Otisky uložených kolmých větví v průběžném zdivu.
  const branches: NonNullable<Corners['branches']> = [];
  const a = project.wallNodes[wall.startNode],
    b = project.wallNodes[wall.endNode];
  if (a && b) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy);
    for (const w of Object.values(project.walls)) {
      const n = w.masonry;
      if (!n || w.floorId !== wall.floorId || w.id === wall.id || !len) continue;
      for (const start of [true, false]) {
        if ((start ? n.leftJoin : n.rightJoin) !== 'bond') continue;
        const p = project.wallNodes[start ? w.startNode : w.endNode],
          q = project.wallNodes[start ? w.endNode : w.startNode];
        if (!p || !q) continue;
        const center = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len;
        const x = q.x - p.x,
          y = q.y - p.y;
        if (
          center <= 0.01 ||
          center >= len - 0.01 ||
          Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) > 0.01 * len ||
          Math.abs(x * dx + y * dy) > 1e-6 * len * Math.hypot(x, y)
        )
          continue;
        if (n.height !== m.height || n.bed !== m.bed || firstCourse(n) !== firstCourse(m)) {
          warnings.push(
            'Převazba T-spoje není možná při rozdílných výškách řad. Zkontrolujte napojení.',
          );
          continue;
        }
        branches.push({
          center,
          depth: n.depth,
          odd: through(x, y),
          rise: w.heightMm - n.top - m.base,
          ring: n.ringRow,
        });
      }
    }
  }
  return { left, right, fixed, branches, warnings: [...new Set(warnings)] };
}
// Po přesunech u rohů a otvorů mohou vedle sebe zůstat dva krátké díly.
// Zrušenou spáru vyplní nový kus, krajní spáry zůstanou na místě.
function combineCuts(parts: BlockPiece[], m: Masonry, voids: Box[]) {
  const removed = new Set<BlockPiece>();
  let prev: BlockPiece | undefined;
  for (const part of [...parts].sort((a, b) => a.row - b.row || a.x - b.x)) {
    if (
      prev &&
      prev.row === part.row &&
      prev.y === part.y &&
      prev.h === part.h &&
      !prev.notches.length &&
      !part.notches.length &&
      round(prev.x + prev.w + m.joint) === part.x
    ) {
      const w = round(part.x + part.w - prev.x);
      const combined = { ...prev, w };
      if (w <= m.length && !voids.some((v) => overlap(combined, v))) {
        prev.w = w;
        prev.full = w === m.length && prev.h === m.height;
        removed.add(part);
        continue;
      }
    }
    prev = part;
  }
  return parts.filter((p) => !removed.has(p));
}

export function masonryPlan(
  axis: number,
  height: number,
  openings: Hole[],
  m: Masonry,
  corners: Corners = {},
  floorBuildUpMm = 0,
) {
  const left = corners.left?.extension ?? corners.left?.half ?? corners.fixed?.left ?? m.left,
    width = round(
      axis +
        left +
        (corners.right?.extension ?? corners.right?.half ?? corners.fixed?.right ?? m.right),
    ),
    // Stěna je měřená od desky. Skladba podlahy posouvá otvory, nikoli horní hranu zdiva.
    floorY = round(floorBuildUpMm - m.base),
    rise = round(height - m.base - m.top);
  if (
    !Number.isFinite(floorBuildUpMm) ||
    floorBuildUpMm < 0 ||
    !Object.values(m).every((v) => typeof v !== 'number' || Number.isFinite(v)) ||
    Math.min(width, rise, m.length, m.height, m.depth) <= 0 ||
    Math.min(m.joint, m.bed, m.top, m.base, m.shift) < 0 ||
    m.shift >= m.length
  )
    throw new Error(
      'Zkontrolujte rozměry zdiva a tvárnic. Posun musí být menší než délka tvárnice.',
    );
  const pitch = m.length + m.joint,
    step = m.height + m.bed;
  const baseJoint = round(m.baseJoint ?? 0);
  if ((m.baseJoint ?? 0) < 0 || baseJoint >= rise)
    throw new Error('Zakládací spára musí být nezáporná a nižší než výška zdiva.');
  const rows = Math.ceil(round(rise - baseJoint) / step);
  if (rows * (1 + Math.ceil(width / pitch)) > 10000 || rows > 500 || openings.length > 300)
    throw new Error('Příliš mnoho dílů. Zkontrolujte jednotky a rozměry v mm.');
  const holes = openings.flatMap((o) => {
    const { startMm, endMm } = openingWallSpan(o);
    // Pod průchozím otvorem nevytvářet práh ze zdiva.
    const floor = o.floorMm ?? floorBuildUpMm;
    const belowFloor = o.sillMm === 0 && o.kind !== 'window' ? floor : 0;
    const clipped = overlap(
      { x: 0, y: 0, w: width, h: rise },
      {
        x: round(startMm + left),
        y: round(o.sillMm + floor - m.base - belowFloor),
        w: round(endMm - startMm),
        h: round(o.heightMm + belowFloor),
      },
    );
    return clipped ? [clipped] : [];
  });
  const courses = [];

  for (let i = 0; i < rows; i++) {
    const y = round(baseJoint + i * step),
      h = round(Math.min(m.height, rise - y));

    const inset = (c?: Corner) => (c && c.oddThrough !== (i % 2 === 0) ? 2 * c.half : 0);
    const l = inset(corners.left),
      r = inset(corners.right);
    if (width <= l + r) throw new Error('Stěna je pro vazbu rohů příliš krátká.');
    courses.push({ l, r, y, h, length: round(width - l - r) });
  }
  const lintels: Box[] = [];
  const lintelWarnings: string[] = [];
  if (m.lintelHeight !== undefined || m.bearing !== undefined) {
    const { lintelHeight, bearing } = m;
    if (!lintelHeight || !bearing || Math.min(lintelHeight, bearing) <= 0)
      throw new Error('Zadejte kladnou výšku a uložení překladu.');
    for (const [i, o] of openings.entries()) {
      const { startMm, endMm } = openingWallSpan(o);
      const custom = o.id ? m.lintelSizes?.[o.id] : undefined;
      const length = custom ? custom.length : endMm - startMm + 2 * bearing;
      const support = (length - (endMm - startMm)) / 2;
      if (
        custom &&
        (!Number.isFinite(length) ||
          !Number.isFinite(custom.height) ||
          custom.height <= 0 ||
          support <= 0)
      )
        throw new Error('Překlad P' + (i + 1) + ' musí být delší než otvor a mít kladnou výšku.');
      const beam = {
        x: round(startMm + left - support),
        y: round(o.sillMm + o.heightMm + (o.floorMm ?? floorBuildUpMm) - m.base),
        w: round(length),
        h: custom?.height ?? lintelHeight,
      };
      const issue = (reason: string) => lintelWarnings.push('Překlad P' + (i + 1) + ' · ' + reason);
      if (custom && round(support) < bearing) issue('uložení je menší než výchozí hodnota stěny');
      if (beam.y < 0 || round(beam.y + beam.h) > rise) issue('nevejde se do výšky zdiva');
      if (
        beam.x < 0 ||
        round(beam.x + beam.w) > width ||
        courses.some(
          (c) =>
            c.y < beam.y + beam.h &&
            c.y + c.h > beam.y &&
            (beam.x < c.l || round(beam.x + beam.w) > width - c.r),
        )
      )
        issue('uložení přesahuje do rohu nebo mimo stěnu');
      if (holes.some((h) => overlap(h, beam))) issue('zasahuje do otvoru');
      for (const [j, other] of lintels.entries())
        if (overlap(other, beam)) issue('kolize s překladem P' + (j + 1));
      lintels.push(beam);
    }
  }
  const ringWarnings: string[] = [];
  const selected = m.ringRow ? courses[m.ringRow - 1] : undefined;
  const ring = selected
    ? { row: m.ringRow!, x: selected.l, y: selected.y, w: selected.length, h: selected.h }
    : undefined;
  if (m.ringRow && !ring) ringWarnings.push('Vybraná řada už neexistuje. Zvolte jinou řadu věnce.');
  if (ring) {
    if (holes.some((o) => overlap(o, ring))) ringWarnings.push('Věnec zasahuje do otvoru.');
    lintels.forEach((b, i) => {
      if (overlap(b, ring))
        ringWarnings.push(
          'Věnec se překrývá s překladem P' + (i + 1) + '. Ověřte detail podle projektu.',
        );
    });
  }
  const pockets: Box[] = [];
  for (const branch of corners.branches ?? []) {
    for (const [i, c] of courses.entries()) {
      if (branch.odd !== (i % 2 === 0) || branch.ring === i + 1 || c.y >= branch.rise) continue;
      const pocket = {
        x: round(left + branch.center - branch.depth / 2),
        y: c.y,
        w: branch.depth,
        h: Math.min(c.h, branch.rise - c.y),
      };
      if (
        ring?.row === i + 1 ||
        [...holes, ...lintels, ...pockets].some((v) => overlap(v, pocket)) ||
        pocket.x < c.l ||
        pocket.x + pocket.w > width - c.r
      ) {
        ringWarnings.push('Kolize převazby T-spoje v řadě ' + (i + 1) + '. Kapsa nebyla odečtena.');
        continue;
      }
      pockets.push(pocket);
    }
  }
  const first = courses[0]!;
  // Zakládací malta se klade pouze pod zdivem první řady, mimo průchozí otvory.
  const foundation =
    baseJoint > 0
      ? split(
          { x: first.l, y: 0, w: first.length, h: baseJoint },
          [...holes, ...pockets]
            .filter((o) => o.y <= baseJoint && o.y + o.h > baseJoint)
            .map((o) => ({ ...o, y: 0, h: baseJoint })),
        )
      : [];
  const voids = [...holes, ...lintels, ...pockets];
  const lines = courses.map(({ l, r, y, h }, i) => ({
    from: m.reverse ? r : l,
    to: width - (m.reverse ? l : r),
    y,
    h,
    row: i + 1,
    active: voids.filter((o) => o.y < y + h && o.y + o.h > y),
  }));
  const profile = akuProfile(m);
  const aligned = profile?.paired && pitch === 250 && ((m.minBond ?? 0) > 0 || m.shift === 125);
  function lay(line: (typeof lines)[number], offset: number, pieces: BlockPiece[]) {
    if (line.row === ring?.row) return;
    const { from, to, y, h, active, row } = line;
    for (let j = 0; j * pitch - offset < width; j++) {
      const start = j * pitch - offset;
      const w = round(Math.min(to, start + m.length) - Math.max(from, start));
      if (w <= 0 || h <= 0) continue;
      const x = round(m.reverse ? width - Math.max(from, start) - w : Math.max(from, start));
      const tile = { x, y, w, h };
      const hits = active.filter((o) => overlap(tile, o));
      for (const p of split(tile, hits)) {
        const notches = hits.flatMap((o) => {
          const cut = overlap(p, o);
          return cut ? [cut] : [];
        });
        const sourceX = m.reverse ? width - start - m.length : start;
        const piece: BlockPiece = {
          ...p,
          row,
          notches,
          full: p.w === m.length && p.h === m.height && !notches.length,
        };
        if (aligned && profile) {
          piece.cutLeft = round(p.x - sourceX);
          piece.channels = [61.5, 186.5]
            .map((dx) => round(sourceX + dx))
            .filter((x) => {
              const radius = profile.diameter / 2;
              return (
                x - radius >= p.x &&
                x + radius <= round(p.x + p.w) &&
                !notches.some((n) => x + radius > n.x && x - radius < n.x + n.w)
              );
            });
        }
        pieces.push(piece);
      }
    }
  }

  // Jedna mřížka pro liché a jedna pro sudé řady zachová pravidelnou vazbu.
  const minimum = m.minBond ?? 0;
  if (minimum > pitch / 2)
    throw new Error('Minimální posun nesmí překročit polovinu délky tvárnice se spárou.');
  function variant(parity: number, offset: number) {
    const parts: BlockPiece[] = [];
    for (let i = parity; i < rows; i += 2) lay(lines[i]!, offset, parts);
    let cuts = 0,
      shortest = m.length;
    for (const p of parts) {
      if (!p.full) cuts++;
      shortest = Math.min(shortest, p.w);
    }
    // Po přesunu dořezu z rohu zůstane druhá spára na místě.
    // Nesmí kolidovat s prvním celým kusem v sousední řadě.
    const line = lines[parity],
      adjacent = lines[1 - parity];
    let conflicts = 0;
    if (line && adjacent) {
      const remainder = (x: number) => round(((x % pitch) + pitch) % pitch) || pitch;
      if (
        (m.reverse ? corners.right : corners.left) &&
        Math.abs(
          line.from + remainder(m.length - offset - line.from) + pitch - adjacent.from - m.length,
        ) < minimum
      )
        conflicts++;
      if (
        (m.reverse ? corners.left : corners.right) &&
        Math.abs(line.to - remainder(line.to + offset) - pitch - adjacent.to + m.length) < minimum
      )
        conflicts++;
    }
    return { offset, cuts, shortest, conflicts };
  }
  const distance = (a: number, b: number) => Math.min(Math.abs(a - b), pitch - Math.abs(a - b));
  let odd = 0,
    even = m.shift;
  if (minimum > 0) {
    // Zarovnat začátek či konec celého kusu s rohem nebo ostěním.
    const candidates = new Set([0, m.shift, pitch / 2]);
    function edge(start: number, end: number) {
      for (const v of [-start, m.length - end])
        candidates.add(round(((v % pitch) + pitch) % pitch));
    }
    for (const line of lines.slice(0, 2)) edge(line.from, line.to);
    if (corners.left && corners.right) {
      for (const { from, to } of lines.slice(0, 2)) {
        const rest = (to - from + m.joint) % pitch;
        for (const size of [rest / 2, (rest + pitch) / 2])
          candidates.add(round((((pitch - size - from) % pitch) + pitch) % pitch));
      }
    }
    for (const o of voids) {
      const x = m.reverse ? width - o.x - o.w : o.x;
      edge(x + o.w, x);
    }
    // Omezit počet přepočtů u rozsáhlých plánů.
    const offsets = Array.from(candidates).slice(
      0,
      Math.max(4, Math.min(96, Math.floor(150000 / (rows * (1 + Math.ceil(width / pitch)))))),
    );
    const odds = offsets.map((v) => variant(0, v)),
      evens = offsets.map((v) => variant(1, v));
    let fewestConflicts = Infinity,
      best = Infinity,
      largest = 0,
      bond = 0;
    for (const a of odds)
      for (const b of evens) {
        const gap = distance(a.offset, b.offset);
        if (gap + 1e-8 < minimum) continue;
        const cuts = a.cuts + b.cuts,
          shortest = Math.min(a.shortest, b.shortest);
        if (aligned && Math.abs(gap - 125) > 1e-8) continue;
        const conflicts = aligned ? 0 : a.conflicts + b.conflicts;
        if (conflicts > fewestConflicts) continue;
        if (
          conflicts < fewestConflicts ||
          cuts < best ||
          (cuts === best && (shortest > largest || (shortest === largest && gap > bond)))
        ) {
          fewestConflicts = conflicts;
          best = cuts;
          largest = shortest;
          bond = gap;
          odd = a.offset;
          even = b.offset;
        }
      }
  }
  const pieces: BlockPiece[] = [];
  for (const line of lines) lay(line, line.row % 2 ? odd : even, pieces);

  const cornerRows: number[] = [];
  const jambRows = new Set<number>();
  const buttLeft = (corners.fixed?.left ?? 0) < 0,
    buttRight = (corners.fixed?.right ?? 0) < 0;
  if (corners.left || corners.right || holes.length || buttLeft || buttRight) {
    const retry: (() => void)[] = [];
    const jobs: { width: number; run: () => void }[] = [];
    const groups = courses.map(() => [] as BlockPiece[]);
    for (const piece of pieces) groups[piece.row - 1]!.push(piece);
    for (const group of groups) group.sort((a, b) => a.x - b.x);
    for (const [index, group] of groups.entries()) {
      const course = courses[index]!;
      const end = round(width - course.r);
      const active = lines[index]!.active.filter((o) => !lintels.includes(o));
      const starts = new Set(active.map((o) => round(o.x + o.w)));
      const ends = new Set(active.map((o) => o.x));
      function protect(pos: number, right: boolean, corner: boolean, final = false) {
        const edge = group[pos];
        if (!edge || (edge.w === m.length && !edge.notches.length)) return;
        // Přehodit jen obdélníkové díly ve stejném souvislém úseku.
        // Vnější obrys dvojice i počet dořezů zůstávají stejné.
        const inner = group[pos + (right ? -1 : 1)];
        if (
          !aligned &&
          minimum > 0 &&
          inner &&
          inner.w === m.length &&
          !inner.notches.length &&
          !edge.notches.length &&
          edge.h === course.h &&
          inner.h === course.h &&
          edge.y === course.y &&
          inner.y === course.y
        ) {
          const [a, b] = right ? [inner, edge] : [edge, inner];
          const touchesOtherCorner = right
            ? corners.left && inner.x === course.l
            : corners.right && round(inner.x + inner.w) === end;
          const touchesOtherJamb = right ? starts.has(inner.x) : ends.has(round(inner.x + inner.w));
          if (
            !touchesOtherCorner &&
            (corner || !touchesOtherJamb) &&
            round(a.x + a.w + m.joint) === b.x
          ) {
            const joint = round(a.x + b.w);
            const clear = (other: BlockPiece) =>
              other.notches.length
                ? other.x > joint + m.joint + minimum || other.x + other.w < joint - minimum
                : Math.abs(round(other.x + other.w - joint)) >= minimum &&
                  Math.abs(round(other.x - joint - m.joint)) >= minimum;
            if ((groups[index - 1] ?? []).every(clear) && (groups[index + 1] ?? []).every(clear)) {
              b.x = round(joint + m.joint);
              [a.w, b.w] = [b.w, a.w];
              [a.full, b.full] = [b.full, a.full];
              return;
            }
          }
        }
        if (!corner) jambRows.add(index + 1);
        else if (!final) retry.push(() => protect(pos, right, true, true));
        else if (cornerRows.at(-1) !== index + 1) cornerRows.push(index + 1);
      }
      const last = group.at(-1);
      if (corners.left && group[0]?.x === course.l) protect(0, false, true);
      if (corners.right && last && round(last.x + last.w) === end)
        protect(group.length - 1, true, true);
      // Nejprve řešit rohy ve všech řadách, poté nejužší kusy u ostění.
      if (minimum > 0 && active.length)
        for (const [pos, p] of group.entries()) {
          if (p.y !== course.y || p.h !== course.h || p.notches.length || p.w === m.length)
            continue;
          if (starts.has(p.x)) jobs.push({ width: p.w, run: () => protect(pos, false, false) });
          if (ends.has(round(p.x + p.w)))
            jobs.push({ width: p.w, run: () => protect(pos, true, false) });
        }
    }
    for (const run of retry) run();
    for (const job of jobs.sort((a, b) => a.width - b.width)) job.run();
    // Na tupo nelze dát celou tvárnici do všech řad bez průběžné spáry.
    // Rozložíme krátký krajní díl se sousedem při zachování vnějších hran dvojice.
    if (!aligned && m.balanceEnds && minimum > 0 && (buttLeft || buttRight)) {
      for (const [index, group] of groups.entries()) {
        const course = courses[index]!;
        function balance(a?: BlockPiece, b?: BlockPiece) {
          if (
            !a ||
            !b ||
            a.notches.length ||
            b.notches.length ||
            a.y !== course.y ||
            b.y !== course.y ||
            a.h !== course.h ||
            b.h !== course.h ||
            round(a.x + a.w + m.joint) !== b.x
          )
            return;
          if (Math.min(a.w, b.w) >= m.length / 4) return;
          const total = round(a.w + b.w);
          if (total <= m.length) return;
          const target = total / 2;
          const near = [...(groups[index - 1] ?? []), ...(groups[index + 1] ?? [])];
          for (const size of [
            target,
            target - minimum / 2,
            target + minimum / 2,
            target - minimum,
            target + minimum,
          ]) {
            const w = round(size),
              rest = round(total - w);
            if (Math.min(w, rest) <= Math.min(a.w, b.w) || Math.max(w, rest) > m.length) continue;
            const joint = round(a.x + w);
            if (
              near.some((o) =>
                o.notches.length
                  ? o.x <= joint + m.joint + minimum && o.x + o.w >= joint - minimum
                  : Math.abs(round(o.x + o.w - joint)) < minimum ||
                    Math.abs(round(o.x - joint - m.joint)) < minimum,
              )
            )
              continue;
            a.w = w;
            b.x = round(joint + m.joint);
            b.w = rest;
            a.full = b.full = false;
            return;
          }
        }
        if (buttLeft && group[0]?.x === 0) balance(group[0], group[1]);
        const last = group.at(-1);
        if (buttRight && last && round(last.x + last.w) === width) balance(group.at(-2), last);
      }
    }
  }
  return {
    width,
    rise,
    foundation,
    floorY,
    left,
    holes,
    lintels,
    lintelWarnings,
    ring,
    ringWarnings,
    rows,
    pockets,
    aligned,
    pieces: !aligned && minimum > 0 ? combineCuts(pieces, m, voids) : pieces,
    cornerRows,
    jambRows: [...jambRows].sort((a, b) => a - b),
    courses,
    bond: round(distance(odd, even)),
  };
}
