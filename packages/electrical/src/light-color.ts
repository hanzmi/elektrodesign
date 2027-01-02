import type { Device } from '@ed/core';

/** Lineární sRGB se svítivostí 1, aby barva neměnila osvětlenost. */
export type Tint = [number, number, number];

/** Bez zadané hodnoty obraz počítá s touto teplotou a program to ukáže. */
export const COLOR_DEFAULTS = { colorK: 4000, warmK: 2700, coolK: 6500 } as const;
/** Vyvážení bílé obrazu: světlo této teploty vypadá bíle. */
export const WHITE_K = 4000;

/**
 * Barva tepelného zářiče. Křivka chromatičnosti podle Kima a kol. (2002), platná 1 667 až
 * 25 000 K; mimo rozsah se vezme krajní hodnota.
 */
function blackbody(kelvin: number): Tint {
  const t = Math.min(25_000, Math.max(1667, kelvin));
  const [a, b, c] = [1e9 / t ** 3, 1e6 / t ** 2, 1e3 / t];
  const x =
    t <= 4000
      ? -0.2661239 * a - 0.2343589 * b + 0.8776956 * c + 0.17991
      : -3.0258469 * a + 2.1070379 * b + 0.2226347 * c + 0.24039;
  const y =
    t <= 2222
      ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
      : t <= 4000
        ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
        : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  const [X, Z] = [x / y, (1 - x - y) / y];
  return [
    Math.max(0, 3.2404542 * X - 1.5371385 - 0.4985314 * Z),
    Math.max(0, -0.969266 * X + 1.8760108 + 0.041556 * Z),
    Math.max(0, 0.0556434 * X - 0.2040259 + 1.0572252 * Z),
  ];
}
const even = ([r, g, b]: Tint): Tint => {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b || 1;
  return [r / y, g / y, b / y];
};
/** Barva světla po vyvážení bílé. */
export function kelvinTint(kelvin: number, white = WHITE_K): Tint {
  const [own, ref] = [blackbody(kelvin), blackbody(white)];
  return even([own[0] / ref[0], own[1] / ref[1], own[2] / ref[2]]);
}
export function hexTint(hex: string): Tint {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return even([c[0]!, c[1]!, c[2]!]);
}

type Limits = Pick<NonNullable<Device['light']>, 'limitW' | 'channelLimitW'>;
/**
 * Skutečné úrovně kanálů 0 až 1 po mezích výkonu. Napřed platí mez každého kanálu, pak společná,
 * která ubere oběma stejným poměrem, aby se nezměnila barva. Regulace je lineární: poloviční
 * úroveň dá poloviční příkon i tok.
 */
export function channelDrive(
  limits: Limits,
  watts: readonly [number, number],
  wanted: readonly [number, number],
): { levels: [number, number]; watts: number; limited: boolean } {
  const cap = (i: 0 | 1) => {
    const max = limits.channelLimitW?.[i];
    return max === undefined || watts[i] * wanted[i] <= max ? wanted[i] : max / watts[i];
  };
  let levels: [number, number] = [cap(0), cap(1)];
  const sum = levels[0] * watts[0] + levels[1] * watts[1];
  const k = limits.limitW !== undefined && sum > limits.limitW ? limits.limitW / sum : 1;
  levels = [levels[0] * k, levels[1] * k];
  return {
    levels,
    watts: sum * k,
    limited: levels.some((v, i) => v < wanted[i as 0 | 1] - 1e-9),
  };
}
/** Podíl teplého a studeného kanálu pro cílovou teplotu; mimo rozsah krajní kanál. */
export function mixForKelvin(kelvin: number, warmK: number, coolK: number): [number, number] {
  // mísí se v obrácené teplotě, tam je přechod barvy rovnoměrný
  const t = (1 / kelvin - 1 / coolK) / (1 / warmK - 1 / coolK);
  const w = Math.min(1, Math.max(0, t));
  const top = Math.max(w, 1 - w) || 1;
  return [(w / top) * 100, ((1 - w) / top) * 100];
}
