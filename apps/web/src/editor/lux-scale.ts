/** Stupnice osvětlenosti, stejná pro mapu v okně Osvětlení i pro plochy ve 3D. */
export const palette = [
  '#142344',
  '#285a95',
  '#139bad',
  '#60c597',
  '#e7df75',
  '#ffac4e',
  '#ffebda',
];
export const scale = [0, 50, 100, 200, 300, 500, 750];
const channel = (k: number, j: number) => parseInt(palette[k]!.slice(j, j + 2), 16);
/** Složky 0 až 255 v sRGB. */
export function luxRgb(lx: number): [number, number, number] {
  const i = scale.findIndex((n) => n > lx);
  const at = (k: number) => [1, 3, 5].map((j) => channel(k, j)) as [number, number, number];
  if (i < 1) return at(lx < 0 ? 0 : palette.length - 1);
  const t = (lx - scale[i - 1]!) / (scale[i]! - scale[i - 1]!);
  const [a, b] = [at(i - 1), at(i)];
  return a.map((v, j) => Math.round(v * (1 - t) + b[j]! * t)) as [number, number, number];
}
export const color = (lx: number) => `rgb(${luxRgb(lx).join(',')})`;
