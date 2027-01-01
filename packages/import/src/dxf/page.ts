import { mmPerPtForScale } from '../pdf/scale';
import type { PdfPage, PdfPath, PdfSegment, PdfText, Pt } from '../pdf/types';
import { aciColor, onPaper } from './color';
import { entityShape, plainText } from './entities';
import { DxfError, type DxfFile, type DxfRecord, first, nameKey, num, readDxf } from './read';
import { IDENTITY, type Matrix, apply, mapSegment, multiply, rad } from './shapes';

/**
 * Modelový prostor DXF jako stránka výkresu se stejným modelem jako PDF. Rozpoznání stěn, otvorů
 * a místností je proto společné. Jednotky jsou známé ze souboru, list je jen pomocný.
 */

/** Program v profilu importu; profily z PDF se na DXF nenabízejí a naopak. */
export const DXF_GENERATOR = 'DXF';

export const DXF_UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 } as const;
export type DxfUnit = keyof typeof DXF_UNITS;

export interface DxfDrawing {
  page: PdfPage;
  /** Bodů listu na jednotku výkresu. */
  ptPerUnit: number;
  unit: DxfUnit;
  /** Jednotka je odhad z velikosti výkresu, soubor ji neuvádí nebo neodpovídá. */
  unitGuessed: boolean;
  /** Entity, které se nenačetly: typ a počet, od nejčastějšího. */
  unread: { type: string; count: number }[];
  /** Objekty daleko mimo výkres, které se vynechaly. */
  farAway: number;
  /** Chybějící externí výkresy. */
  external: string[];
  /** Vložené bloky, vnější před vnořenými. */
  inserts: DxfInsert[];
}

/** Vložený blok (značka) na listu; souřadnice v bodech listu, y dolů. */
export interface DxfInsert {
  /** U dynamického bloku jméno předlohy, u bloku z připojeného výkresu bez jeho jména. */
  block: string;
  layer: string;
  at: Pt;
  /** Natočení na listu ve stupních, po směru hodin. */
  angleDeg: number;
  /** Obálka kresby; null, když blok nic nekreslí. */
  box: DxfBox | null;
  /** Atributy včetně neviditelných, podle názvu. */
  attributes: Record<string, string>;
  /** Blok, ve kterém je vložený (index v seznamu). */
  parent: number | null;
}

/** mm na bod listu pro zvolenou jednotku výkresu. */
export const dxfMmPerPt = (d: Pick<DxfDrawing, 'ptPerUnit'>, unit: DxfUnit) =>
  DXF_UNITS[unit] / d.ptPerUnit;

/** Hodnoty $INSUNITS, které ve stavebních výkresech dávají smysl. */
const INSUNITS: Record<number, DxfUnit> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
/** Rozumná velikost stavebního výkresu v mm; mimo ni je jednotka v souboru špatně. */
const MIN_DRAWING_MM = 2_000;
const MAX_DRAWING_MM = 1_000_000;

/** Nejdelší strana pomocného listu (pt); víc PDF nedovolí. */
const MAX_SHEET_PT = 14_000;
/** Okraj listu: obrys domu pak nesahá přes celý list a nevypadá jako rámeček. */
const MARGIN = 0.1;
const SHEET_SCALES = [50, 100, 200, 500, 1000, 2000, 5000, 10_000];

const MAX_SEGMENTS = 1_000_000;
const MAX_DEPTH = 16;
/** Kolikrát se smí opakovat blok v jednom poli. */
const MAX_ARRAY = 2_500;
/** Typy bez vlastní kresby; nehlásí se jako nenačtené. */
const SILENT = new Set([
  'ATTDEF',
  'SEQEND',
  'VERTEX',
  'POINT',
  'VIEWPORT',
  'WIPEOUT',
  'XLINE',
  'RAY',
]);

const PT_PER_MM = 72 / 25.4;
/** Výchozí tloušťka pera AutoCADu, mm. */
const DEFAULT_PEN_MM = 0.25;
const PATTERN_FILL = '#dfe3e8';

interface RawText {
  str: string;
  at: Pt;
  angleDeg: number;
  size: number;
}

/** Co entita převezme od bloku, ve kterém leží. */
interface Context {
  m: Matrix;
  layer: string;
  stroke: string;
  weight: number;
  dash: number[];
  depth: number;
  /** Index bloku v `inserts`, ve kterém entita leží. */
  insert: number | null;
}

interface RawInsert extends Omit<DxfInsert, 'at' | 'angleDeg' | 'box'> {
  m: Matrix;
  base: Pt;
  paths: [from: number, to: number];
}

/** soubor$0$blok a soubor|blok → blok */
const ownName = (s: string) => s.split(/\$\d+\$|\|/).at(-1)!;

class Builder {
  readonly paths: PdfPath[] = [];
  readonly texts: RawText[] = [];
  readonly unread = new Map<string, number>();
  readonly external = new Set<string>();
  readonly inserts: RawInsert[] = [];
  private segments = 0;
  private readonly lineScale: number;

  constructor(private readonly file: DxfFile) {
    this.lineScale = Number.parseFloat(file.header.get('$LTSCALE') ?? '') || 1;
  }

  run(entities: readonly DxfRecord[], ctx: Context): void {
    for (let i = 0; i < entities.length; i++) {
      const r = entities[i]!;
      const children: DxfRecord[] = [];
      if (r.type === 'POLYLINE' || (r.type === 'INSERT' && num(r, 66) === 1)) {
        while (['VERTEX', 'ATTRIB'].includes(entities[i + 1]?.type ?? '')) {
          children.push(entities[++i]!);
        }
      }
      // papírový prostor (rozvržení) a skryté objekty
      if (num(r, 67) === 1 || num(r, 60) === 1) continue;
      this.entity(r, children, ctx);
    }
  }

  private entity(r: DxfRecord, children: readonly DxfRecord[], ctx: Context): void {
    const own = first(r, 8)?.trim() ?? '0';
    // vrstva 0 uvnitř bloku znamená vrstvu, na kterou je blok vložený
    const layerName = own === '0' && ctx.depth > 0 ? ctx.layer : own;
    const layer = this.file.layers.get(nameKey(layerName));
    if (layer?.hidden) return;
    const color = num(r, 62, 256);
    const inner: Context = {
      ...ctx,
      layer: layerName,
      stroke:
        first(r, 420) !== undefined
          ? onPaper(num(r, 420))
          : color === 0
            ? ctx.stroke
            : color !== 256
              ? aciColor(color)
              : layer?.trueColor != null
                ? onPaper(layer.trueColor)
                : aciColor(layer?.color ?? 7),
      weight: this.pen(num(r, 370, -1), layer?.weight, ctx),
      dash: this.dash(r, layer?.lineType, ctx),
    };

    if (r.type === 'INSERT') return this.insert(r, children, inner);
    if (r.type === 'DIMENSION') return this.dimension(r, inner);
    if (['TEXT', 'MTEXT', 'ATTRIB'].includes(r.type)) return this.text(r, inner);
    if (SILENT.has(r.type)) return;
    const shape = entityShape(r, children);
    if (!shape) {
      this.unread.set(r.type, (this.unread.get(r.type) ?? 0) + 1);
      return;
    }
    const m = shape.mirrored ? multiply(ctx.m, [-1, 0, 0, 1, 0, 0]) : ctx.m;
    const segments = shape.segments
      .map((s) => mapSegment(s, (p) => apply(m, p)))
      .filter((s) => [s.a.x, s.a.y, s.b.x, s.b.y].every(Number.isFinite));
    if (segments.length === 0) return;
    this.segments += segments.length;
    if (this.segments > MAX_SEGMENTS) throw new DxfError('size');
    this.paths.push({
      index: this.paths.length,
      segments,
      closed: shape.closed ?? false,
      style: shape.fill
        ? {
            widthPt: 0,
            stroke: null,
            fill: shape.fill === 'solid' ? inner.stroke : PATTERN_FILL,
            dash: [],
            layer: layer?.name ?? layerName,
          }
        : {
            widthPt: inner.weight,
            stroke: inner.stroke,
            fill: null,
            dash: inner.dash,
            layer: layer?.name ?? layerName,
          },
    });
  }

  /** Tloušťka pera v pt: −1 podle vrstvy, −2 podle bloku, −3 výchozí. */
  private pen(own: number, layer: number | undefined, ctx: Context): number {
    if (own === -2) return ctx.weight;
    const w = own === -1 ? (layer ?? -3) : own;
    return (w < 0 ? DEFAULT_PEN_MM : w / 100) * PT_PER_MM;
  }

  /** Čárkování v jednotkách výkresu, na body se převede s listem. */
  private dash(r: DxfRecord, layer: string | undefined, ctx: Context): number[] {
    const own = nameKey(first(r, 6)?.trim() ?? 'BYLAYER');
    if (own === 'BYBLOCK') return ctx.dash;
    const pattern = this.file.lineTypes.get(own === 'BYLAYER' ? nameKey(layer ?? '') : own) ?? [];
    const k = this.lineScale * num(r, 48, 1);
    return pattern.length > 1 ? pattern.map((v) => Math.abs(v) * k) : [];
  }

  private insert(r: DxfRecord, attribs: readonly DxfRecord[], ctx: Context): void {
    for (const a of attribs) {
      // neviditelný atribut
      if (!(num(a, 70) & 1)) this.entity(a, [], { ...ctx, depth: ctx.depth + 1 });
    }
    const block = this.file.blocks.get(nameKey(first(r, 2)?.trim() ?? ''));
    if (!block) return;
    if (block.external && block.entities.length === 0) {
      this.external.add(block.name);
      return;
    }
    if (ctx.depth >= MAX_DEPTH) return;
    const [sin, cos] = [Math.sin(rad(num(r, 50))), Math.cos(rad(num(r, 50)))];
    const [sx, sy] = [num(r, 41, 1) || 1, num(r, 42, 1) || 1];
    const columns = Math.max(1, num(r, 70, 1));
    const rows = Math.max(1, num(r, 71, 1));
    if (columns * rows > MAX_ARRAY) throw new DxfError('size');
    const base = num(r, 230, 1) < 0 ? multiply(ctx.m, [-1, 0, 0, 1, 0, 0]) : ctx.m;
    for (let c = 0; c < columns; c++)
      for (let w = 0; w < rows; w++) {
        const [dx, dy] = [c * num(r, 44), w * num(r, 45)];
        const place: Matrix = [
          cos * sx,
          sin * sx,
          -sin * sy,
          cos * sy,
          num(r, 10) + cos * dx - sin * dy,
          num(r, 20) + sin * dx + cos * dy,
        ];
        const m = multiply(multiply(base, place), [1, 0, 0, 1, -block.x, -block.y]);
        const insert = this.record(block.name, attribs, ctx, m, block);
        this.run(block.entities, {
          ...ctx,
          m,
          depth: ctx.depth + 1,
          insert: insert ? this.inserts.length - 1 : ctx.insert,
        });
        if (insert) insert.paths[1] = this.paths.length;
      }
  }

  private record(
    name: string,
    attribs: readonly DxfRecord[],
    ctx: Context,
    m: Matrix,
    base: Pt,
  ): RawInsert | null {
    const block = ownName(this.file.dynamic.get(nameKey(name)) ?? name);
    // tabulky a kóty mají vlastní bezejmenné bloky
    if (/^\*[^U]/i.test(block)) return null;
    const attributes: Record<string, string> = {};
    for (const a of attribs) {
      const tag = first(a, 2)?.trim();
      const value = plainText(first(a, 1) ?? '', false)
        .join(' ')
        .trim();
      if (tag && value) attributes[tag] = value;
    }
    const insert: RawInsert = {
      block,
      layer: this.file.layers.get(nameKey(ctx.layer))?.name ?? ctx.layer,
      attributes,
      parent: ctx.insert,
      m,
      base: { x: base.x, y: base.y },
      paths: [this.paths.length, this.paths.length],
    };
    this.inserts.push(insert);
    return insert;
  }

  /** Kóta nese hotovou kresbu v bloku, který leží rovnou na svém místě. */
  private dimension(r: DxfRecord, ctx: Context): void {
    const block = this.file.blocks.get(nameKey(first(r, 2)?.trim() ?? ''));
    if (!block?.entities.length) {
      this.unread.set(r.type, (this.unread.get(r.type) ?? 0) + 1);
      return;
    }
    if (ctx.depth < MAX_DEPTH) this.run(block.entities, { ...ctx, depth: ctx.depth + 1 });
  }

  private text(r: DxfRecord, ctx: Context): void {
    const multi = r.type === 'MTEXT';
    const raw = multi
      ? r.g
          .filter((g) => g[0] === 3 || g[0] === 1)
          .map((g) => g[1])
          .join('')
      : (first(r, 1) ?? '');
    const rows = plainText(raw, multi).map((s) => s.trim());
    if (!rows.some(Boolean)) return;
    const h = num(r, 40) || 1;
    // text psaný odspodu (normála dolů) je v zrcadlené rovině
    const m = !multi && num(r, 230, 1) < 0 ? multiply(ctx.m, [-1, 0, 0, 1, 0, 0]) : ctx.m;
    const attach = multi ? num(r, 71, 1) : 0;
    const [across, up] = multi
      ? [(attach - 1) % 3, Math.floor((attach - 1) / 3)]
      : [num(r, 72), num(r, r.type === 'ATTRIB' ? 74 : 73)];
    const end = first(r, 11) === undefined ? null : { x: num(r, 11), y: num(r, 21) };
    const start = { x: num(r, 10), y: num(r, 20) };
    // text roztažený mezi dva body (3 a 5) začíná v prvním a míří k druhému
    const stretched = !multi && (across === 3 || across === 5) && end !== null;
    const aligned = !multi && !stretched && (across !== 0 || up !== 0) && end !== null;
    const at = aligned ? end : start;
    const angle = stretched
      ? Math.atan2(end.y - start.y, end.x - start.x)
      : multi && end
        ? Math.atan2(end.y, end.x)
        : rad(num(r, 50));
    const u = { x: Math.cos(angle), y: Math.sin(angle) };
    // posun účaří: vodorovně podíl šířky, svisle podíl výšky
    const shift = across === 1 || across === 4 ? 0.5 : across === 2 ? 1 : 0;
    const spacing = h * 1.66 * (num(r, 44, 1) || 1);
    const block = h + spacing * (rows.length - 1);
    const top = multi ? [-h, block / 2 - h, block - h][up]! : aligned ? [0, 0, -h / 2, -h][up]! : 0;
    rows.forEach((str, i) => {
      if (!str) return;
      const along = -shift * 0.6 * h * str.length;
      const rise = top - i * spacing;
      const origin = { x: at.x + u.x * along - u.y * rise, y: at.y + u.y * along + u.x * rise };
      const p = apply(m, origin);
      const q = apply(m, { x: origin.x + u.x, y: origin.y + u.y });
      const size = h * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      if (![p.x, p.y, size].every(Number.isFinite) || size === 0) return;
      this.texts.push({
        str,
        at: p,
        angleDeg: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI,
        size,
      });
    });
  }
}

/** Obdélník na listu. */
export interface DxfBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Obálka z krajních i řídicích bodů. */
function boxOf(segments: readonly PdfSegment[]): DxfBox {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const s of segments)
    for (const p of s.kind === 'line' ? [s.a, s.b] : [s.a, s.c1, s.c2, s.b]) {
      b.x0 = Math.min(b.x0, p.x);
      b.y0 = Math.min(b.y0, p.y);
      b.x1 = Math.max(b.x1, p.x);
      b.y1 = Math.max(b.y1, p.y);
    }
  return b;
}

/**
 * Okolí, ve kterém leží výkres: střed souboru podle 2. a 98. percentilu středů s rezervou jeho
 * velikosti. Zapomenutý objekt v počátku souřadnic by jinak list zvětšil na kilometry.
 */
function mainArea(boxes: readonly DxfBox[]): DxfBox {
  const range = (values: number[]): [number, number] => {
    values.sort((a, b) => a - b);
    // i z malého výkresu smí vypadnout aspoň jeden objekt na každé straně
    const cut = values.length >= 10 ? Math.ceil(values.length * 0.02) : 0;
    return [values[cut]!, values[values.length - 1 - cut]!];
  };
  const [x0, x1] = range(boxes.map((b) => (b.x0 + b.x1) / 2));
  const [y0, y1] = range(boxes.map((b) => (b.y0 + b.y1) / 2));
  const reach = Math.max(x1 - x0, y1 - y0) || Infinity;
  return { x0: x0 - reach, y0: y0 - reach, x1: x1 + reach, y1: y1 + reach };
}

/** Jednotka ze souboru, pokud s ní výkres vychází jako stavba; jinak odhad z velikosti. */
function unitOf(file: DxfFile, size: number): { unit: DxfUnit; guessed: boolean } {
  const declared = INSUNITS[Number(file.header.get('$INSUNITS'))];
  const fits = (u: DxfUnit) =>
    size * DXF_UNITS[u] >= MIN_DRAWING_MM && size * DXF_UNITS[u] <= MAX_DRAWING_MM;
  if (declared && fits(declared)) return { unit: declared, guessed: false };
  // dům je zhruba 5–50 m: tisíce a desetitisíce jsou mm, desítky m
  return { unit: size >= 4_000 ? 'mm' : size >= 400 ? 'cm' : 'm', guessed: true };
}

export function dxfDrawing(bytes: Uint8Array): DxfDrawing {
  const file = readDxf(bytes);
  const b = new Builder(file);
  b.run(file.entities, {
    m: IDENTITY,
    layer: '0',
    stroke: '#000000',
    weight: DEFAULT_PEN_MM * PT_PER_MM,
    dash: [],
    depth: 0,
    insert: null,
  });
  if (b.paths.length === 0) throw new DxfError('empty');

  const boxes = b.paths.map((p) => boxOf(p.segments));
  const area = mainArea([...boxes]);
  const near = (x: DxfBox) =>
    x.x0 <= area.x1 && x.x1 >= area.x0 && x.y0 <= area.y1 && x.y1 >= area.y0;
  const kept = b.paths.filter((_, i) => near(boxes[i]!));
  const keptTexts = b.texts.filter((t) => near({ x0: t.at.x, x1: t.at.x, y0: t.at.y, y1: t.at.y }));
  const all = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  boxes.filter(near).forEach((x) => {
    all.x0 = Math.min(all.x0, x.x0);
    all.y0 = Math.min(all.y0, x.y0);
    all.x1 = Math.max(all.x1, x.x1);
    all.y1 = Math.max(all.y1, x.y1);
  });
  const size = Math.max(all.x1 - all.x0, all.y1 - all.y0);
  const { unit, guessed } = unitOf(file, size);

  const sheet = (n: number) => (DXF_UNITS[unit] * size * (1 + 2 * MARGIN)) / mmPerPtForScale(n);
  const scale = SHEET_SCALES.find((n) => sheet(n) <= MAX_SHEET_PT);
  if (!scale) throw new DxfError('size');
  const k = DXF_UNITS[unit] / mmPerPtForScale(scale);
  const margin = MARGIN * size;
  const at = (p: Pt): Pt => ({
    x: (p.x - all.x0 + margin) * k,
    y: (all.y1 + margin - p.y) * k,
  });
  return {
    page: {
      widthPt: (all.x1 - all.x0 + 2 * margin) * k,
      heightPt: (all.y1 - all.y0 + 2 * margin) * k,
      generator: DXF_GENERATOR,
      paths: kept.map((p, index) => ({
        ...p,
        index,
        segments: p.segments.map((s) => mapSegment(s, at)),
        style: { ...p.style, dash: p.style.dash.map((d) => d * k) },
      })),
      texts: keptTexts.map((t): PdfText => ({
        str: t.str,
        at: at(t.at),
        angleDeg: Math.round(t.angleDeg * 100) / 100,
        sizePt: t.size * k,
      })),
    },
    ptPerUnit: k,
    unit,
    unitGuessed: guessed,
    unread: [...b.unread]
      .map(([type, count]) => ({ type, count }))
      .sort((x, y) => y.count - x.count),
    farAway: b.paths.length - kept.length + b.texts.length - keptTexts.length,
    external: [...b.external],
    inserts: b.inserts.map(({ m, base, paths, ...i }) => {
      const origin = at(apply(m, base));
      const along = at(apply(m, { x: base.x + 1, y: base.y }));
      const own = boxes.slice(...paths);
      const corners = own.flatMap((x) => [at({ x: x.x0, y: x.y0 }), at({ x: x.x1, y: x.y1 })]);
      return {
        ...i,
        at: origin,
        angleDeg: (Math.atan2(along.y - origin.y, along.x - origin.x) * 180) / Math.PI,
        box: own.length
          ? {
              x0: Math.min(...corners.map((c) => c.x)),
              y0: Math.min(...corners.map((c) => c.y)),
              x1: Math.max(...corners.map((c) => c.x)),
              y1: Math.max(...corners.map((c) => c.y)),
            }
          : null,
      };
    }),
  };
}
