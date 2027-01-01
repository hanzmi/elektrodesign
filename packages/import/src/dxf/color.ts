/** Barva AutoCADu (ACI 1–255) jako #rrggbb na bílém papíru. */
export function aciColor(index: number): string {
  const basic = ['', 'ff0000', 'ffff00', '00ff00', '00ffff', '0000ff', 'ff00ff', '000000'];
  const gray = [51, 80, 105, 130, 190, 0];
  if (index >= 1 && index <= 7) return onPaper(Number.parseInt(basic[index]!, 16));
  if (index === 8) return '#808080';
  if (index === 9) return '#a0a0a0';
  if (index >= 250 && index <= 255) return onPaper((gray[index - 250] ?? 0) * 0x010101);
  if (index < 10 || index > 255) return '#000000';
  // odstíny po 15°, v každém pět jasů a k nim poloviční sytost
  const hue = (Math.floor(index / 10) - 1) * 15;
  const value = [255, 189, 129, 104, 79][Math.floor((index % 10) / 2)]!;
  const low = index % 2 ? value / 2 : 0;
  const channel = (shift: number) => {
    const h = (hue + shift) % 360;
    const x = h < 60 ? h / 60 : h < 180 ? 1 : h < 240 ? (240 - h) / 60 : 0;
    return Math.round(low + (value - low) * x);
  };
  return onPaper((channel(120) << 16) | (channel(0) << 8) | channel(240));
}

/** Bílá kreslí černě a světlé barvy tmavěji, jinak by na papíru nebyly vidět. */
export function onPaper(rgb: number): string {
  let c = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
  const light = (0.299 * c[0]! + 0.587 * c[1]! + 0.114 * c[2]!) / 255;
  if (Math.min(...c) >= 235) c = [0, 0, 0];
  else if (light > 0.65) c = c.map((v) => Math.round((v * 0.5) / light));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
