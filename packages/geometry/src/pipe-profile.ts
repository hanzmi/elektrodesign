import type { Id } from '@ed/core';
import type { PipeAssembly, PlacedPipe, PlacedPipeEnd } from './pipes';
import { pipeExit } from './pipe-commands';

export interface PipeProfilePiece {
  partId: Id;
  mark: string;
  /** Rozvinutá vzdálenost od začátku větve a výška dna nad ±0; bez rozměrů profilu výška osy. */
  s0: number;
  z0: number;
  s1: number;
  z1: number;
  /** Vnitřní průměr na začátku a konci; null = nezadaný. */
  bore0: number | null;
  bore1: number | null;
  slopePct: number | null;
}
export interface PipeProfileLine {
  /** Hlavní směr sestavy, nebo boční větev z tohoto dílu. */
  from: { partId: Id; mark: string } | null;
  pieces: PipeProfilePiece[];
  /** Kde z větve odbočuje jiná. */
  taps: { s: number; z: number; mark: string }[];
}
const invert = (e: PlacedPipeEnd) => e.invertMm ?? e.at[2];

/** Rozvinuté podélné profily: hlavní směr a každá boční větev zvlášť, ve směru skládání. */
export function pipeProfiles(a: PipeAssembly): PipeProfileLine[] {
  const parts = new Map(a.parts.map((x) => [x.part.id, x]));
  const out: PipeProfileLine[] = [];
  const line = (first: PlacedPipe, from: PipeProfileLine['from']) => {
    const row: PipeProfileLine = { from, pieces: [], taps: [] };
    out.push(row);
    const later: { x: PlacedPipe; from: PipeProfileLine['from'] }[] = [];
    let s = 0;
    for (let x: PlacedPipe | undefined = first; x;) {
      const own: PlacedPipeEnd = x.ends[x.part.own]!;
      const exit: number | null = pipeExit(x.product, x.part.own);
      const next: PlacedPipeEnd | null = exit === null ? null : (x.ends[exit] ?? null);
      const end = next ?? own;
      // délka se měří po osách obou ramen
      const flat = Math.hypot(end.at[0] - own.at[0], end.at[1] - own.at[1]);
      row.pieces.push({
        ...{ partId: x.part.id, mark: x.mark, slopePct: x.slopePct },
        ...{ s0: s, z0: invert(own), bore0: own.boreMm },
        ...{ s1: s + flat, z1: invert(end), bore1: end.boreMm },
      });
      for (const e of x.ends) {
        if (e === own || e === next || !e.mate) continue;
        row.taps.push({ s: s + flat / 2, z: invert(e), mark: parts.get(e.mate.partId)!.mark });
        later.push({ x: parts.get(e.mate.partId)!, from: { partId: x.part.id, mark: x.mark } });
      }
      s += flat;
      const follow: PlacedPipe | undefined = next?.mate ? parts.get(next.mate.partId) : undefined;
      // zasunutí se do délky počítá jednou
      if (follow && next) s -= next.insertMm ?? 0;
      x = follow;
    }
    for (const v of later) line(v.x, v.from);
  };
  const root = a.parts.find((x) => !x.part.on);
  if (root) line(root, null);
  return out;
}
