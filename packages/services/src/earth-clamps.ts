import {
  type EarthDetail,
  type EarthJointKind,
  type EarthJointSetting,
  type EarthProtectionLayer,
  clampMark,
} from '@ed/core';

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
  /** Vodič mimo rozsah profilů svorky. want null = pro pásek nebo drát svorka není. */
  outside: {
    material: string;
    what: 'strip' | 'thick' | 'wire';
    haveMm: number;
    want: { min: number | null; max: number | null } | null;
  }[];
  /** Co chybí, aby šlo provedení ověřit; profile = z označení vodiče nejde přečíst průřez. */
  unknown: ('lap' | 'axis' | 'length' | 'profile')[];
  /** Těla se do přesahu vejdou; null = nejde ověřit. */
  fits: boolean | null;
}

const EPS = 1e-6;
/** Vodiče mimo rozsah, který výrobce pro svorku uvádí. */
function outsideProfile(
  range: NonNullable<NonNullable<EarthDetail['clamp']>['profile']>,
  materials: readonly (string | null)[],
): EarthClampCheck['outside'] {
  const list: EarthClampCheck['outside'] = [];
  const { stripMinMm, stripMaxMm, thickMinMm, thickMaxMm, wireMinMm, wireMaxMm } = range;
  const any = (...v: (number | undefined)[]) => v.some((x) => x !== undefined);
  for (const material of new Set(materials)) {
    const x = conductorProfile(material);
    if (!material || !x) continue;
    const check = (
      what: 'strip' | 'thick' | 'wire',
      haveMm: number,
      min?: number,
      max?: number,
    ) => {
      if (haveMm < (min ?? 0) - EPS || haveMm > (max ?? Infinity) + EPS)
        list.push({ material, what, haveMm, want: { min: min ?? null, max: max ?? null } });
    };
    const strip = any(stripMinMm, stripMaxMm, thickMinMm, thickMaxMm);
    const wire = any(wireMinMm, wireMaxMm);
    if (x.shape === 'wire') {
      if (wire) check('wire', x.widthMm, wireMinMm, wireMaxMm);
      else if (strip) list.push({ material, what: 'wire', haveMm: x.widthMm, want: null });
    } else if (strip) {
      check('strip', x.widthMm, stripMinMm, stripMaxMm);
      check('thick', x.heightMm, thickMinMm, thickMaxMm);
    } else if (wire) list.push({ material, what: 'strip', haveMm: x.widthMm, want: null });
  }
  return list;
}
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
  const range = clamp?.profile;
  const outside = range ? outsideProfile(range, materials) : [];
  const unknown: EarthClampCheck['unknown'] = [];
  if (range && materials.some((m) => m && !conductorProfile(m))) unknown.push('profile');
  if (along && !lapMm) unknown.push('lap');
  if (along && on.some((x) => x.axisMm === null)) unknown.push('axis');
  if (along && on.length && lengthMm === null) unknown.push('length');
  return {
    ...{ layout, lapMm, planned: bodies.length, fitted: on.length, bodies, gaps },
    missing: bodies.filter((x) => !x.fitted).map((x) => x.mark),
    ...{ out, overlaps, wide, outside, unknown },
    fits:
      out.length || overlaps.length || wide.length || outside.length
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
/** Všechny výrobky ochrany jednoho spoje: hlavní a další vrstvy. */
export function protectionLayers(detail: EarthDetail | null | undefined): EarthProtectionLayer[] {
  const x = detail?.protection;
  return x?.kind === 'product' ? [x, ...(x.layers ?? [])] : [];
}
export const protectionNames = (detail: EarthDetail | null | undefined): string =>
  protectionLayers(detail)
    .map((x) => x.name)
    .join(' + ');
/** Odkud je spotřeba: zadaná na spoj, na metr chráněné délky, nebo z ovinutí. */
export function protectionUse(
  detail: EarthDetail,
  x: EarthProtectionLayer,
): { qty: number; from: 'joint' | 'metre' | 'wrap' } | null {
  if (x.perJoint !== null) return { qty: x.perJoint, from: 'joint' };
  const mm = protectedMm(detail);
  if (mm === null) return null;
  if (x.perM !== undefined) {
    const qty = (x.perM * mm) / 1000;
    return {
      qty: x.unit === 'ks' ? Math.ceil(qty - EPS) : Math.round(qty * 1e6) / 1e6,
      from: 'metre',
    };
  }
  if (!x.wrap || x.unit !== 'm') return null;
  const { girthMm, widthMm, overlapMm, layers } = x.wrap;
  if (girthMm === null || widthMm === null || overlapMm === null || layers === null) return null;
  const pitch = widthMm - overlapMm;
  const tape = (layers * mm * Math.hypot(girthMm, pitch)) / pitch / 1000;
  return { qty: Math.round(tape * 1e6) / 1e6, from: 'wrap' };
}
/** Chybí u některé vrstvy spotřeba? */
export const protectionOpen = (detail: EarthDetail): boolean =>
  protectionLayers(detail).some((x) => !protectionUse(detail, x));
