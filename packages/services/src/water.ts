/** Dynamická viskozita vody, Pa·s (Vogelova rovnice, 0–370 °C, chyba do 2,5 %). */
export const waterViscosity = (t: number) => 2.414e-5 * 10 ** (247.8 / (t + 273.15 - 140));
/** Hustota vody, kg/m³ (Kellova aproximace). */
export const waterDensity = (t: number) =>
  1000 * (1 - ((t + 288.9414) / (508929.2 * (t + 68.12963))) * (t - 3.9863) ** 2);
export const WATER_J_KGK = 4186;
