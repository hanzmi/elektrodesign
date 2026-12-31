import { type EarthDetail, type EarthJointKind, type EarthJointSetting, clampMark } from '@ed/core';

/** Průřez vodiče přečtený z jeho označení. */
export interface ConductorProfile {
  shape: 'strip' | 'wire';
  widthMm: number;
  heightMm: number;
}
const n = (v: string) => Number(v.replace(',', '.'));
/** „FeZn 30 × 4“ je pásek, „⌀10“ nebo „FeZn 10“ drát. Průřez v mm² ani jiné označení neodhaduje. */
export function conductorProfile(material: string | null): ConductorProfile | null {
  if (!material || /mm\s*(²|2)/.test(material)) return null;
  const strip = /(\d+(?:[.,]\d+)?)\s*[x×*/]\s*(\d+(?:[.,]\d+)?)/i.exec(material);
  if (strip) {
    const [a, b] = [n(strip[1]!), n(strip[2]!)];
    const [w, h] = [Math.max(a, b), Math.min(a, b)];
    // „1 × 16“ je kabel, ne pásek
    return w >= 10 && h >= 2 ? { shape: 'strip', widthMm: w, heightMm: h } : null;
  }
  const wire =
    /(?:[⌀ØøΦ]|\bd\s*=?|průměr)\s*(\d+(?:[.,]\d+)?)/i.exec(material) ??
    /\b(?:FeZn|AlMgSi|nerez)\s+(\d+(?:[.,]\d+)?)\s*(?:mm)?$/i.exec(material.trim());
  return wire ? { shape: 'wire', widthMm: n(wire[1]!), heightMm: n(wire[1]!) } : null;
}

/** Jedno tělo svorky. Vzdálenosti jsou od začátku přesahu po vodiči. */
export interface EarthClampBody {
  mark: string;
  axisMm: number | null;
  lengthMm: number | null;
  /** V nákresu je osazená; jinak zůstává prázdná pozice. */
  fitted: boolean;
  /** Od začátku přesahu k tělu a od těla k jeho konci; záporné = vyčnívá. */
  startMm: number | null;
  endMm: number | null;
}
export interface EarthClampCheck {
  /** along = vodiče vedou souběžně, across = připojení bez souběhu. */
  layout: 'along' | 'across';
  lapMm: number | null;
  /** Počet svorek podle provedení a kolik je jich osazených. */
  planned: number;
  fitted: number;
  bodies: EarthClampBody[];
  /** Sousední osazené svorky: rozteč os a volná mezera mezi těly; záporná = překryv. */
  gaps: { a: string; b: string; axisMm: number; freeMm: number | null }[];
  missing: string[];
  out: { mark: string; side: 'start' | 'end'; byMm: number }[];
  overlaps: { a: string; b: string; byMm: number }[];
  /** Vodič širší, než svorka pojme. */
  wide: { material: string; widthMm: number; maxMm: number; byMm: number }[];
  /** Co chybí, aby šla poloha ověřit. */
  unknown: ('lap' | 'axis' | 'length')[];
  /** Těla se do přesahu vejdou; null = nejde ověřit. */
  fits: boolean | null;
}

const EPS = 1e-6;
/** Přesah a svorky jednoho spoje: skutečné polohy, mezery a co se nevejde. */
export function clampCheck(
  kind: EarthJointKind,
  detail: EarthDetail | null,
  setting: Pick<EarthJointSetting, 'clamps'> | undefined,
  materials: readonly (string | null)[],
): EarthClampCheck {
  const lapMm = detail?.lapMm ?? null;
  const clamp = detail?.clamp ?? null;
  // u kolmého připojení se podélný přesah nevymýšlí
  const layout = kind === 'splice' || (kind !== 'cross' && (lapMm ?? 0) > 0) ? 'along' : 'across';
  const along = layout === 'along';
  const lengthMm = clamp?.lengthMm ?? null;
  const bodies = Array.from({ length: clamp?.count ?? 0 }, (_, i): EarthClampBody => {
    const mark = clampMark(i);
    const own = setting?.clamps?.[mark];
    const axisMm = along
      ? ((own?.axisMm !== undefined ? own.axisMm : detail?.axesMm?.[i]) ?? null)
      : null;
    const known = axisMm !== null && lengthMm !== null;
    return {
      ...{ mark, axisMm, lengthMm, fitted: !own?.off },
      startMm: known ? axisMm - lengthMm / 2 : null,
      endMm: known && lapMm !== null ? lapMm - axisMm - lengthMm / 2 : null,
    };
  });
  const on = bodies.filter((x) => x.fitted);
  const placed = on
    .filter((x) => x.axisMm !== null)
    .sort((a, b) => a.axisMm! - b.axisMm! || (a.mark < b.mark ? -1 : 1));
  const gaps = placed.slice(1).map((b, i) => {
    const a = placed[i]!;
    const axis = b.axisMm! - a.axisMm!;
    return {
      a: a.mark,
      b: b.mark,
      axisMm: axis,
      freeMm: lengthMm === null ? null : axis - lengthMm,
    };
  });
  const out = on.flatMap((x) =>
    (['start', 'end'] as const).flatMap((side) => {
      const by = -(x[`${side}Mm`] ?? 0);
      return by > EPS ? [{ mark: x.mark, side, byMm: by }] : [];
    }),
  );
  const overlaps = gaps.flatMap((x) =>
    x.freeMm !== null && x.freeMm < -EPS ? [{ a: x.a, b: x.b, byMm: -x.freeMm }] : [],
  );
  const maxMm = clamp?.maxWidthMm;
  const wide = materials.flatMap((material) => {
    const widthMm = conductorProfile(material)?.widthMm;
    return material && widthMm && maxMm && widthMm > maxMm + EPS
      ? [{ material, widthMm, maxMm, byMm: widthMm - maxMm }]
      : [];
  });
  const unknown: EarthClampCheck['unknown'] = [];
  if (along && !lapMm) unknown.push('lap');
  if (along && on.some((x) => x.axisMm === null)) unknown.push('axis');
  if (along && on.length && lengthMm === null) unknown.push('length');
  return {
    ...{ layout, lapMm, planned: bodies.length, fitted: on.length, bodies, gaps },
    missing: bodies.filter((x) => !x.fitted).map((x) => x.mark),
    ...{ out, overlaps, wide, unknown },
    fits:
      out.length || overlaps.length || wide.length
        ? false
        : !along || unknown.length || !on.length
          ? null
          : true,
  };
}

/** Délka pod ochranou: souběh a přesah ochrany na obou koncích; null = nejde určit. */
export function protectedMm(detail: EarthDetail | null): number | null {
  const x = detail?.protection;
  if (x?.kind !== 'product' || x.overMm === undefined || !detail!.lapMm) return null;
  return detail!.lapMm + 2 * x.overMm;
}
/** Spotřeba ochrany na jeden spoj: zadaná, nebo podle chráněné délky. */
export function protectionQty(detail: EarthDetail | null): number | null {
  const x = detail?.protection;
  if (x?.kind !== 'product') return null;
  if (x.perJoint !== null) return x.perJoint;
  const mm = protectedMm(detail);
  if (x.perM === undefined || mm === null) return null;
  const qty = (x.perM * mm) / 1000;
  return x.unit === 'ks' ? Math.ceil(qty - EPS) : Math.round(qty * 1e6) / 1e6;
}
