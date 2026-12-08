import type { AnchorPlacement, Id, Project } from '@ed/core';
import type { Draft } from 'immer';
import { freezePlacement } from './devices';

type D = Draft<Project>;

/** Vše, co nese vlastní kotvu: prvky mimo rámeček a rámečky. */
export function anchorOwners(d: D): { placement: Draft<AnchorPlacement> }[] {
  const out: { placement: Draft<AnchorPlacement> }[] = [];
  for (const v of Object.values(d.devices)) {
    if (v.placement.kind !== 'assembly') out.push(v as { placement: Draft<AnchorPlacement> });
  }
  for (const a of Object.values(d.assemblies)) out.push(a);
  return out;
}

/** Stěna zmizí: prvky na ní i u jejích otvorů zůstanou volně na svém místě (M2 §6). */
export function releaseWallAnchors(d: D, wallId: Id): void {
  for (const owner of anchorOwners(d)) {
    const pl = owner.placement;
    const onWall =
      (pl.kind === 'wall' && pl.wallId === wallId) ||
      (pl.kind === 'opening' && d.openings[pl.openingId]?.wallId === wallId);
    if (!onWall) continue;
    const free = freezePlacement(d as Project, pl as AnchorPlacement);
    if (free) owner.placement = free;
  }
}

/** Okno zmizí: vázané prvky zůstanou na líci stejné stěny na stejném místě (C6). */
export function releaseOpeningAnchors(d: D, openingId: Id): void {
  const o = d.openings[openingId];
  if (!o) return;
  for (const owner of anchorOwners(d)) {
    const pl = owner.placement;
    if (pl.kind !== 'opening' || pl.openingId !== openingId) continue;
    owner.placement = {
      kind: 'wall',
      wallId: o.wallId,
      offsetMm: o.offsetMm + pl.alongMm,
      side: pl.side,
    };
  }
}
