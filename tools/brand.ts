import { readFileSync, writeFileSync } from 'node:fs';

/** Varianty loga ze zdroje brand/stavonaut.svg (`pnpm brand`). */
export const brandUrl = new URL('../brand/', import.meta.url);

const PETROL = '#082D3B';
const pathOf = (source: string, id: string) => {
  const tag = new RegExp(`<path id="${id}"[^>]*/>`).exec(source)?.[0];
  if (!tag) throw new Error(`brand/stavonaut.svg nemá prvek ${id}`);
  return tag.replace(` id="${id}"`, '');
};

export function brandFiles(source: string): Record<string, string> {
  const [dome, brim, visor, line, glint, word] = [
    'kopule',
    'lem',
    'hledi',
    'linka',
    'odlesk',
    'napis',
  ].map((id) => pathOf(source, id)) as [string, string, string, string, string, string];
  const svg = (width: number, body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 640" role="img" aria-label="Stavonaut">${body}</svg>\n`;
  const both = (name: string, symbol: string, text: string) => ({
    [`${name}.svg`]: svg(640, symbol),
    [`${name.replace('symbol', 'logo')}.svg`]: svg(2086, symbol + text),
  });
  const contour = (tag: string, color: string, width: number) =>
    tag.replace(/fill="[^"]*"/, `fill="none" stroke="${color}" stroke-width="${width}"`);
  const recolor = (tag: string, color: string) => tag.replaceAll(/#[0-9A-F]{3,6}\b/g, color);

  const full = dome + brim + visor + line + glint;
  // tmavé pozadí: petrolejové hledí by splynulo, drží ho světlý obrys
  const dark = dome + brim + contour(visor, '#FFF', 20) + visor + line + glint;
  // jedna barva: bílé linky a mezera mezi lemem a hledím jsou průhledné
  const cut = (id: string, body: string) =>
    `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="640" height="640"><path fill="#FFF" d="M0 0H640V640H0Z"/>${body}</mask>`;
  const mono =
    cut('lem', recolor(visor, '#000') + contour(visor, '#000', 24)) +
    cut('hledi', recolor(line + glint, '#000')) +
    recolor(dome, PETROL) +
    `<g mask="url(#lem)">${recolor(brim, PETROL)}</g><g mask="url(#hledi)">${visor}</g>`;
  // do 24 px: bez tenké linky, širší drážky i mezera a větší odlesk
  const small =
    `<path fill="#00B8A6" d="M66 252C76 160 128 98 206 62V170a24 24 0 0 0 48 0V60C254 32 270 20 296 19H345C371 20 387 32 387 60V170a24 24 0 0 0 48 0V62C513 98 565 160 575 252Z"/>` +
    `<path fill="#00B8A6" d="M66 292H575a56 56 0 0 1 0 112H66a56 56 0 0 1 0-112Z"/>` +
    visor +
    glint
      .replace('stroke-width="56"', 'stroke-width="84"')
      .replace(/ d="[^"]*"/, ' d="M340 500L444 402"');
  return {
    ...both('symbol', full, word),
    ...both('symbol-tmave-pozadi', dark, recolor(word, '#FFF')),
    ...both('symbol-jednobarevne', mono, word),
    'symbol-maly.svg': svg(640, small),
    // karta prohlížeče bývá světlá i tmavá, obrys na světlé není vidět
    'favicon.svg': svg(640, contour(visor, '#FFF', 36) + small),
  };
}

if (process.argv[1]?.endsWith('brand.ts'))
  for (const [name, body] of Object.entries(
    brandFiles(readFileSync(new URL('stavonaut.svg', brandUrl), 'utf8')),
  ))
    writeFileSync(new URL(name, brandUrl), body);
