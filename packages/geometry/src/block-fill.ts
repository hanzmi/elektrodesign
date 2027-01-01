import {
  type FormBlockPiece,
  type FormBlockType,
  type Id,
  type Project,
  blockRowStage,
} from '@ed/core';
import { type LaidBlock, type LayingProduct, blockLayout } from './block-laying';

/** Součet výplně; `missing` jsou díly bez doloženého údaje. */
export interface FillSum {
  litres: number;
  pieces: number;
  missing: number;
}
export interface FillGroup extends FillSum {
  key: string;
  wallId?: Id;
  typeId?: Id;
  row?: number;
  stage?: number | null;
  concrete?: string;
  /** ID započítaných dílů. */
  ids: string[];
}
export interface BlockPurchase extends LayingProduct {
  stock: number;
  perPallet: number | null;
  /** Dokoupit po odečtení skladu. */
  buy: number;
  /** Celé palety a jednotlivé kusy, nebo jen celé palety s přebytkem. */
  loose: { pallets: number; pieces: number } | null;
  whole: { pallets: number; extra: number } | null;
}
export interface BlockFill {
  total: FillSum;
  /** Ruční opravy, které už jsou v součtu. */
  fixedLitres: number;
  walls: FillGroup[];
  /** Úsek bednění v jedné etapě. */
  parts: FillGroup[];
  rows: FillGroup[];
  types: FillGroup[];
  /** Betonáže: etapa a označení betonu. */
  pours: FillGroup[];
  purchase: BlockPurchase[];
  /** Souvislá výška jedné etapy přes povolenou výšku betonáže. */
  tooHigh: { wallId: Id; stage: number | null; mm: number; maxMm: number }[];
}

/** Rozsah původního kusu, který po řezu zůstal. */
const kept = (x: LaidBlock, full: number) =>
  x.end === 'right' ? [full - x.lengthMm, full] : [0, x.lengthMm];

/** Výplň dílu v litrech; null = výrobce ji pro tento kus nedoložil. */
export function pieceLitres(t: FormBlockType, x: LaidBlock): number | null {
  const { fill } = t;
  const piece: FormBlockPiece | undefined = t.pieces.find(
    (v) => v.kind === x.kind && v.code === x.code,
  );
  if (!fill || !piece) return null;
  const unit = fill.method.startsWith('m3') ? 1000 : 1;
  if (fill.method === 'lPerM2' || fill.method === 'm3PerM2')
    return fill.perM2 === null ? null : (fill.perM2 * unit * x.lengthMm * (x.z1 - x.z0)) / 1e6;
  if (x.cut) {
    const listed = fill.cuts.find((c) => Math.abs(c.lengthMm - x.lengthMm) <= 0.5);
    if (listed) return listed.fill * unit;
  }
  const ratio = x.cut && fill.byLength ? x.lengthMm / piece.lengthMm : null;
  if (fill.method === 'cavity') {
    if (!piece.cavities || piece.groovesL === null) return null;
    // drážky v příčkách se u dořezu bez povoleného poměru nedají rozdělit
    if (x.cut && piece.groovesL > 0 && ratio === null) return null;
    const [from, to] = x.cut ? kept(x, piece.lengthMm) : [0, piece.lengthMm];
    const mm2 = piece.cavities.reduce((s, c) => {
      const at = x.turned ? piece.lengthMm - c.atMm - c.lengthMm : c.atMm;
      return s + Math.max(0, Math.min(to!, at + c.lengthMm) - Math.max(from!, at)) * c.widthMm;
    }, 0);
    return (mm2 * t.heightMm) / 1e6 + piece.groovesL * (ratio ?? 1);
  }
  if (piece.fill === null || (x.cut && ratio === null)) return null;
  return piece.fill * unit * (ratio ?? 1);
}

/** Výplňový beton a nákup tvárnic podle položených dílů. */
export function blockFill(p: Project): BlockFill {
  const layout = blockLayout(p);
  const { blockTypes = [], blockWalls = [] } = p.foundation ?? {};
  const typeOf = new Map(blockTypes.map((x) => [x.id, x]));
  const wallOf = new Map(blockWalls.map((x) => [x.id, x]));
  const groups = (of: (x: LaidBlock) => Omit<FillGroup, keyof FillSum | 'ids'>) => {
    const out = new Map<string, FillGroup>();
    for (const x of layout.pieces) {
      const head = of(x);
      const g = out.get(head.key) ?? { ...head, litres: 0, pieces: 0, missing: 0, ids: [] };
      const litres = pieceLitres(typeOf.get(x.typeId)!, x);
      g.pieces++;
      g.ids.push(x.id);
      if (litres === null) g.missing++;
      else g.litres += litres;
      out.set(head.key, g);
    }
    return [...out.values()];
  };
  const pourKey = (stage: number | null, concrete: string) => `${stage ?? ''}:${concrete}`;
  const walls = groups((x) => ({ key: x.wallId, wallId: x.wallId }));
  const partKey = (id: Id, stage: number | null) => `${id}/${stage ?? ''}`;
  const parts = groups((x) => ({
    key: partKey(x.wallId, x.stage),
    wallId: x.wallId,
    stage: x.stage,
  }));
  const pours = groups((x) => {
    const { concrete } = wallOf.get(x.wallId)!;
    return { key: pourKey(x.stage, concrete), stage: x.stage, concrete };
  });
  const rows = groups((x) => ({ key: `${Math.round(x.z0)}`, row: Math.round(x.z0) }));
  const types = groups((x) => ({ key: x.typeId, typeId: x.typeId }));
  // oprava platí pro celý úsek a patří do etapy jeho první řady
  let fixedLitres = 0;
  for (const w of blockWalls) {
    const litres = w.fillFixes.reduce((s, x) => s + x.litres, 0);
    const own = walls.find((g) => g.key === w.id);
    if (!litres || !own) continue;
    fixedLitres += litres;
    own.litres += litres;
    parts.find((g) => g.key === partKey(w.id, blockRowStage(w, 1)))!.litres += litres;
    pours.find((g) => g.key === pourKey(blockRowStage(w, 1), w.concrete))!.litres += litres;
    types.find((g) => g.key === w.typeId)!.litres += litres;
  }
  const tooHigh: BlockFill['tooHigh'] = [];
  for (const w of blockWalls) {
    const t = typeOf.get(w.typeId);
    if (!t?.maxPourMm || !walls.some((g) => g.key === w.id)) continue;
    let from = 1;
    for (let row = 2; row <= w.rows + 1; row++) {
      const stage = blockRowStage(w, from);
      if (row <= w.rows && blockRowStage(w, row) === stage) continue;
      const mm = (row - from) * t.heightMm + (row - from - 1) * t.bedJointMm;
      if (mm > t.maxPourMm + 0.5) tooHigh.push({ wallId: w.id, stage, mm, maxMm: t.maxPourMm });
      from = row;
    }
  }
  return {
    total: {
      litres: walls.reduce((s, g) => s + g.litres, 0),
      pieces: layout.pieces.length,
      missing: walls.reduce((s, g) => s + g.missing, 0),
    },
    fixedLitres,
    walls,
    parts,
    rows: rows.sort((a, b) => a.row! - b.row!),
    types,
    pours: pours.sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0)),
    purchase: layout.products.map((x): BlockPurchase => {
      const piece = typeOf
        .get(x.typeId)!
        .pieces.find((v) => v.kind === x.kind && v.code === x.code);
      const { stock = 0, perPallet = null } = piece ?? {};
      const buy = Math.max(0, x.bought - stock);
      const pallets = perPallet && Math.ceil(buy / perPallet);
      return {
        ...x,
        stock,
        perPallet,
        buy,
        loose: perPallet ? { pallets: Math.floor(buy / perPallet), pieces: buy % perPallet } : null,
        whole: perPallet && pallets !== null ? { pallets, extra: pallets * perPallet - buy } : null,
      };
    }),
    tooHigh,
  };
}
