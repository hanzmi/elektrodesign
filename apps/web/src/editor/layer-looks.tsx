import type { LayerLook } from '@ed/core';

/** Barvy materiálů v řezu a ve 3D. Jsou jen pomůcka pro rozlišení vrstev, ne vzhled výrobku. */
export const LOOK_COLORS: Record<LayerLook, string> = {
  masonry: '#d99a7c',
  concrete: '#b4b9be',
  insulation: '#f5df86',
  wood: '#d9b47e',
  board: '#dfe3e8',
  plaster: '#e9e4d8',
  screed: '#c6c0b4',
  tile: '#a9c3cf',
  membrane: '#3f5566',
  metal: '#8a97a6',
  air: '#eaf5fb',
  gravel: '#cdbb93',
  other: '#d5cfe0',
};
const INK = '#4b5f73';
/** Šrafa materiálu ve čtverci 10 × 10. */
const HATCH: Partial<Record<LayerLook, string>> = {
  masonry: 'M0 10L10 0M-2 2L2 -2M8 12L12 8',
  concrete: 'M0 10L10 0M-2 2L2 -2M8 12L12 8M2 2h.6M6 7h.6',
  insulation: 'M0 0L5 10L10 0',
  wood: 'M0 3q5 3 10 0M0 8q5 3 10 0',
  board: 'M0 5h10',
  plaster: 'M2 2h.6M7 4h.6M4 8h.6',
  screed: 'M2 3h.6M7 2h.6M5 7h.6M9 8h.6',
  tile: 'M0 0v10M5 0v10',
  gravel: 'M2 4a2 2 0 1 0 .1 0M7 9a1.6 1.6 0 1 0 .1 0',
};
export const lookFill = (prefix: string, look: LayerLook) => `url(#${prefix}-${look})`;
/** Šrafy pro jedno SVG; `size` je rozměr čtverce v jednotkách kresby. */
export function LookPatterns({ prefix, size }: { prefix: string; size: number }) {
  return (
    <defs>
      {(Object.keys(LOOK_COLORS) as LayerLook[]).map((look) => (
        <pattern
          key={look}
          id={`${prefix}-${look}`}
          width={10}
          height={10}
          patternUnits="userSpaceOnUse"
          patternTransform={`scale(${size / 10})`}
        >
          <rect width={10} height={10} fill={LOOK_COLORS[look]} />
          {HATCH[look] && (
            <path d={HATCH[look]} stroke={INK} strokeWidth={0.5} strokeOpacity={0.6} fill="none" />
          )}
        </pattern>
      ))}
    </defs>
  );
}
