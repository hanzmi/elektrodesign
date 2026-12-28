import { readFileSync } from 'node:fs';
import { webLightTheme as fluent } from '@fluentui/react-components';
import { expect, it } from 'vitest';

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
  expect({
    accent: token('accent'),
    strong: token('accent-strong'),
    soft: token('accent-soft'),
    ink: token('ink'),
    line: token('line'),
    danger: token('danger'),
  }).toEqual({
    accent: fluent.colorBrandBackground,
    strong: fluent.colorBrandBackgroundHover,
    soft: fluent.colorBrandBackground2,
    ink: fluent.colorNeutralForeground1,
    line: fluent.colorNeutralStroke1,
    danger: fluent.colorStatusDangerForeground1,
  });
});

it('text má na svém podkladu kontrast aspoň 4,5 : 1 a fokus 3 : 1', () => {
  const pairs: [string, string][] = [
    ['ink', 'surface'],
    ['ink', 'surface-soft'],
    ['muted', 'surface'],
    ['muted', 'surface-soft'],
    ['off-ink', 'off'],
    ['on-accent', 'accent'],
    ['on-accent', 'accent-strong'],
    ['accent-strong', 'accent-soft'],
    ['danger', 'surface'],
    ['danger', 'danger-soft'],
    ['warning', 'warning-soft'],
    ['ok', 'ok-soft'],
  ];
  const low = pairs.filter(([a, b]) => contrast(token(a), token(b)) < 4.5);
  expect(low).toEqual([]);
  expect(contrast(token('focus'), token('surface-soft'))).toBeGreaterThan(3);
});
