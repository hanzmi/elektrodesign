import type { Vec2 } from './vec2';

/** Výsledek magnetu: srovnaný bod a sousedé, ke kterým se srovnal (pro vodicí čáry). */
export interface OrthoSnap {
  point: Vec2;
  guides: Vec2[];
}

/**
 * Magnet na pravý úhel při úpravě lomené čáry: je-li x (nebo y) bodu v toleranci od x (y) některého
 * souseda, srovná se na ni – úsek k tomu sousedovi pak vede svisle (vodorovně). Bere se nejbližší
 * soused v každé ose zvlášť. Nulová tolerance magnet vypne.
 */
export function orthoSnap(p: Vec2, neighbors: readonly Vec2[], tol: number): OrthoSnap {
  let bx: Vec2 | null = null;
  let by: Vec2 | null = null;
  for (const n of neighbors) {
    const dx = Math.abs(n.x - p.x);
    const dy = Math.abs(n.y - p.y);
    if (dx <= tol && (!bx || dx < Math.abs(bx.x - p.x))) bx = n;
    if (dy <= tol && (!by || dy < Math.abs(by.y - p.y))) by = n;
  }
  if (tol <= 0) return { point: { x: p.x, y: p.y }, guides: [] };
  const guides = [bx, by].filter((g): g is Vec2 => g !== null);
  return {
    point: { x: bx ? bx.x : p.x, y: by ? by.y : p.y },
    guides: guides.filter((g, i) => guides.indexOf(g) === i),
  };
}

/**
 * Posun úseku a→b kolmo k jeho převažujícímu směru: vodorovný úsek se hýbe jen svisle, svislý
 * jen vodorovně (šikmý podle delší složky).
 */
export function perpendicularShift(a: Vec2, b: Vec2, d: Vec2): Vec2 {
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? { x: 0, y: d.y } : { x: d.x, y: 0 };
}

/**
 * Posune celý úsek `i` (body i a i+1) o vektor d. Koncové body čáry (prvky) zůstávají na místě –
 * místo nich vznikne nový ohyb, takže z přímé čáry je „schod“. Splývající sousední body se sloučí.
 */
export function shiftSegment(points: readonly Vec2[], i: number, d: Vec2): Vec2[] {
  const n = points.length;
  if (i < 0 || i >= n - 1) return points.map((p) => ({ x: p.x, y: p.y }));
  const out: Vec2[] = [];
  points.forEach((p, k) => {
    const moved = { x: p.x + d.x, y: p.y + d.y };
    if (k === i) {
      if (k === 0) out.push({ x: p.x, y: p.y });
      out.push(moved);
    } else if (k === i + 1) {
      out.push(moved);
      if (k === n - 1) out.push({ x: p.x, y: p.y });
    } else out.push({ x: p.x, y: p.y });
  });
  return out.filter(
    (p, k) => k === 0 || Math.hypot(p.x - out[k - 1]!.x, p.y - out[k - 1]!.y) > 0.5,
  );
}
