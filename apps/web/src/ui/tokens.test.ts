import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { theme as fluent } from './theme';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const token = (name: string) => {
  const value = new RegExp(`--ui-${name}: (#[0-9a-f]{6});`).exec(css)?.[1];
  if (!value) throw Error(`chybí --ui-${name}`);
  return value;
};
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Kontrast podle WCAG 2.2. */
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

it('proměnné se shodují s motivem Fluent', () => {
  const pairs: [string, keyof typeof fluent][] = [
    ['accent', 'colorBrandBackground'],
    ['accent-hover', 'colorBrandBackgroundHover'],
    ['accent-down', 'colorBrandBackgroundPressed'],
    ['on-accent', 'colorNeutralForegroundOnBrand'],
    ['accent-soft', 'colorBrandBackground2'],
    ['accent-strong', 'colorBrandForeground1'],
    ['accent-strong', 'colorCompoundBrandStroke'],
    ['accent-strong', 'colorCompoundBrandBackground'],
    ['focus', 'colorBrandStroke1'],
    ['ink', 'colorNeutralForeground1'],
    ['muted', 'colorNeutralForeground3'],
    ['surface', 'colorNeutralBackground1'],
    ['surface-soft', 'colorNeutralBackground3'],
    ['line', 'colorNeutralStroke1'],
    ['line-soft', 'colorNeutralStroke2'],
    ['danger', 'colorStatusDangerForeground1'],
  ];
  for (const [name, key] of pairs) expect(fluent[key], `${name} – ${key}`).toBe(token(name));
});

it('text má na svém podkladu kontrast aspoň 4,5 : 1 a fokus 3 : 1', () => {
  const pairs: [string, string][] = [
    ['ink', 'surface'],
    ['ink', 'surface-soft'],
    ['muted', 'surface'],
    ['muted', 'surface-soft'],
    ['off-ink', 'off'],
    ['on-accent', 'accent'],
    ['on-accent', 'accent-hover'],
    ['on-accent', 'accent-down'],
    ['surface', 'accent-strong'],
    ['accent-strong', 'surface'],
    ['accent-strong', 'surface-soft'],
    ['accent-strong', 'accent-soft'],
    ['ink', 'accent-soft'],
    ['muted', 'accent-soft'],
    ['danger', 'surface'],
    ['danger', 'danger-soft'],
    ['warning', 'warning-soft'],
    ['ok', 'ok-soft'],
  ];
  const low = pairs.filter(([a, b]) => contrast(token(a), token(b)) < 4.5);
  expect(low).toEqual([]);
  // obrys fokusu kolem tyrkysového tlačítka leží s odstupem na podkladu
  for (const bg of ['surface', 'surface-soft', 'accent-soft'])
    expect(contrast(token('focus'), token(bg)), bg).toBeGreaterThan(3);
  // schválená paleta: bílý text na tyrkysovou nepatří
  expect(contrast(token('on-accent'), token('accent'))).toBeCloseTo(5.8, 1);
  expect(contrast(token('surface'), token('accent'))).toBeLessThan(3);
});
