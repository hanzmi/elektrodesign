import {
  type CommandContext,
  type FoundationSegment,
  type Id,
  type Project,
  plainSegment,
} from '@ed/core';
import { type Draft, current, isDraft } from 'immer';

type D = Draft<Project>;
const copy = (s: Draft<FoundationSegment>): FoundationSegment =>
  structuredClone(isDraft(s) ? current(s) : s);

/** Stěna se rozdělila ve vzdálenosti `cut`: pas zůstane pod oběma částmi. */
export function splitWallStrips(
  d: D,
  wallId: Id,
  newId: Id,
  cut: number,
  ctx: CommandContext,
): void {
  const f = d.foundation;
  if (!f) return;
  const both = (ids: Id[]) => ids.flatMap((id) => (id === wallId ? [id, newId] : [id]));
  if (f.skippedWallIds.includes(wallId)) f.skippedWallIds = both(f.skippedWallIds);
  for (const strip of f.strips) {
    if (strip.wallIds.includes(wallId)) strip.wallIds = both(strip.wallIds);
    if (!strip.segments.some((s) => s.wallId === wallId)) continue;
    strip.segments = strip.segments.flatMap((s) => {
      if (s.wallId !== wallId || (s.toMm !== null && s.toMm <= cut)) return [s];
      const toMm = s.toMm === null ? null : s.toMm - cut;
      if (s.fromMm >= cut) {
        s.wallId = newId;
        s.fromMm -= cut;
        s.toMm = toMm;
        return [s];
      }
      const rest = {
        ...copy(s),
        id: ctx.ids.next(),
        wallId: newId,
        fromMm: 0,
        toMm,
        startExtMm: 0,
      };
      s.toMm = null;
      s.endExtMm = 0;
      return [s, rest];
    });
  }
}

interface Joined {
  id: Id;
  lengthMm: number;
  /** Směr stěny je proti směru spojené stěny. */
  flip: boolean;
}
/** Stěna `b` se připojí za stěnu `a`; pas zůstane na stejném místě i straně. */
export function joinWallStrips(d: D, a: Joined, b: Joined, ctx: CommandContext): void {
  const f = d.foundation;
  if (!f) return;
  const total = a.lengthMm + b.lengthMm;
  if (f.skippedWallIds.includes(b.id) || f.skippedWallIds.includes(a.id)) {
    const all = [a.id, b.id].every((id) => f.skippedWallIds.includes(id));
    f.skippedWallIds = f.skippedWallIds.filter((id) => id !== b.id && (all || id !== a.id));
  }
  for (const strip of f.strips) {
    const parts = [a, b];
    const whole = parts.filter((w) => strip.wallIds.includes(w.id));
    const has = (s: { wallId: Id | null }) => s.wallId === a.id || s.wallId === b.id;
    strip.wallIds = strip.wallIds.filter(
      (id) => id !== b.id && (id !== a.id || whole.length === 2),
    );
    if (whole.length === 2 || (!whole.length && !strip.segments.some(has))) continue;
    for (const w of whole) strip.segments.push(plainSegment(ctx.ids.next(), { wallId: w.id }));
    for (const s of strip.segments) {
      const w = parts.find((x) => x.id === s.wallId);
      if (!w) continue;
      let from = s.fromMm;
      let to = s.toMm ?? w.lengthMm;
      if (w.flip) {
        [from, to] = [w.lengthMm - to, w.lengthMm - from];
        [s.startExtMm, s.endExtMm] = [s.endExtMm, s.startExtMm];
        s.offsetMm = s.offsetMm && -s.offsetMm;
        if (s.formwork) {
          const { left, right, start, end } = s.formwork;
          s.formwork = { left: right, right: left, start: end, end: start };
        }
      }
      const at = w === b ? a.lengthMm : 0;
      s.wallId = a.id;
      s.fromMm = Math.max(0, from + at);
      s.toMm = to + at >= total - 0.5 ? null : to + at;
    }
  }
}

/** Hranice úseků na stěnách ve vzdálenosti od začátku stěny; pro přepočet po posunu stěny. */
export function stripCuts(d: D): { wallId: Id; offsetMm: number; set: (mm: number) => void }[] {
  return (d.foundation?.strips ?? []).flatMap((strip) =>
    strip.segments.flatMap((s) => {
      const { wallId } = s;
      if (!wallId) return [];
      return [
        ...(s.fromMm > 0
          ? [{ wallId, offsetMm: s.fromMm, set: (mm: number) => void (s.fromMm = Math.max(0, mm)) }]
          : []),
        ...(s.toMm !== null
          ? [{ wallId, offsetMm: s.toMm, set: (mm: number) => void (s.toMm = Math.max(0, mm)) }]
          : []),
      ];
    }),
  );
}
