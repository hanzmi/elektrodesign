import { type Vec2, angle, distance, rotate, sub } from './vec2';

/** Měřítko podkladu: kolik mm odpovídá jedné jednotce zdroje (px, pt), z úsečky známé délky. */
export function mmPerUnitFromReference(a: Vec2, b: Vec2, realMm: number): number {
  const d = distance(a, b);
  if (d === 0) throw new RangeError('Body kalibrace nesmí splývat.');
  if (!(realMm > 0)) throw new RangeError('Skutečná délka musí být kladná.');
  return realMm / d;
}

/** Měřítko z měřítka výkresu (1 : n) pro PDF: jednotka = typografický bod (1/72 palce). */
export function mmPerPointForScale(ratio: number): number {
  return (25.4 / 72) * ratio;
}

export interface Placement {
  offsetMm: Vec2;
  rotationDeg: number;
  /** Poměr délek cíl / zdroj; má být 1, jinak podlaží nemají stejné měřítko. */
  scaleRatio: number;
}

/**
 * Umístění (otočení + posun), které převede body src1, src2 na dst1, dst2.
 * Používá se pro zarovnání podlaží přes dva referenční body.
 */
export function placementFromTwoPairs(src1: Vec2, src2: Vec2, dst1: Vec2, dst2: Vec2): Placement {
  const s = sub(src2, src1);
  const d = sub(dst2, dst1);
  const ls = Math.hypot(s.x, s.y);
  if (ls === 0) throw new RangeError('Referenční body nesmí splývat.');
  const rot = angle(d) - angle(s);
  const r1 = rotate(src1, rot);
  return {
    offsetMm: { x: dst1.x - r1.x, y: dst1.y - r1.y },
    rotationDeg: (rot * 180) / Math.PI,
    scaleRatio: Math.hypot(d.x, d.y) / ls,
  };
}

export function applyPlacement(
  p: Vec2,
  placement: Pick<Placement, 'offsetMm' | 'rotationDeg'>,
): Vec2 {
  const r = rotate(p, (placement.rotationDeg * Math.PI) / 180);
  return { x: r.x + placement.offsetMm.x, y: r.y + placement.offsetMm.y };
}

/** Opačný převod: souřadnice projektu → podlaží. */
export function fromPlacement(
  p: Vec2,
  placement: Pick<Placement, 'offsetMm' | 'rotationDeg'>,
): Vec2 {
  const moved = { x: p.x - placement.offsetMm.x, y: p.y - placement.offsetMm.y };
  return rotate(moved, (-placement.rotationDeg * Math.PI) / 180);
}

/**
 * Bod zdroje podkladu (pt u PDF, px u obrázku) → souřadnice podlaží, mm. Stejně jako vykreslení
 * podkladu: výřez od svého levého horního rohu, měřítko, otočení kolem rohu a posun. Null, když
 * podklad není zkalibrovaný.
 */
export function underlayToFloor(
  u: {
    crop: { x: number; y: number } | null;
    mmPerUnit: number | null;
    rotationDeg: number;
    offsetMm: Vec2;
  },
  p: Vec2,
): Vec2 | null {
  if (u.mmPerUnit === null) return null;
  const local = {
    x: (p.x - (u.crop?.x ?? 0)) * u.mmPerUnit,
    y: (p.y - (u.crop?.y ?? 0)) * u.mmPerUnit,
  };
  const r = rotate(local, (u.rotationDeg * Math.PI) / 180);
  return { x: r.x + u.offsetMm.x, y: r.y + u.offsetMm.y };
}

export function projectToLocal(
  p: Vec2,
  placement: Pick<Placement, 'offsetMm' | 'rotationDeg'>,
): Vec2 {
  return rotate(
    { x: p.x - placement.offsetMm.x, y: p.y - placement.offsetMm.y },
    (-placement.rotationDeg * Math.PI) / 180,
  );
}

/** Azimut horní hrany podlaží ve směru hodinových ručiček od severu.
 * V půdorysu jde +x doprava, +y dolů. Bez orientace sever neodhadujeme. */
export function planOrientation(topAzimuthDeg: number | undefined, rotationDeg = 0) {
  if (topAzimuthDeg === undefined) return null;
  const top = (((topAzimuthDeg + rotationDeg) % 360) + 360) % 360;
  const angle = (top * Math.PI) / 180;
  return { topAzimuthDeg: top, north: { x: -Math.sin(angle), y: -Math.cos(angle) } };
}
