import type { GrayImage } from './image';

/**
 * Syntetické obrázky půdorysů pro testy (žádná cizí data): bílé plátno, plné obdélníky
 * stěn, tenké čáry nábytku, oblouky dveří a drobný „text“.
 */
export function blank(width: number, height: number): GrayImage {
  return { width, height, data: new Uint8Array(width * height).fill(255) };
}

export function fillRect(img: GrayImage, x0: number, y0: number, x1: number, y1: number, v = 80) {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) img.data[y * img.width + x] = v;
  }
}

/** Tenká čára (Bresenham, tloušťka w px). */
export function line(
  img: GrayImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  w = 1,
  v = 40,
) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / n);
    const y = Math.round(y0 + ((y1 - y0) * i) / n);
    fillRect(img, x - (w >> 1), y - (w >> 1), x - (w >> 1) + w, y - (w >> 1) + w, v);
  }
}

/** Čtvrtkruh (dveřní oblouk) se středem v (cx, cy), poloměr r, od úhlu a0 do a1 (stupně). */
export function arc(img: GrayImage, cx: number, cy: number, r: number, a0: number, a1: number) {
  const steps = Math.ceil(r * 2);
  for (let i = 0; i <= steps; i++) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    const x = Math.round(cx + r * Math.cos(a));
    const y = Math.round(cy + r * Math.sin(a));
    if (x >= 0 && y >= 0 && x < img.width && y < img.height) img.data[y * img.width + x] = 40;
  }
}

/**
 * Byt 2 místnosti (měřítko 10 mm/px): obvod 30 px (300 mm), příčka 12 px, okno v horní stěně
 * (mezera 100 px s rámem), dveře v příčce (mezera 90 px s obloukem), nábytek a „text“.
 */
export function flatImage(): GrayImage {
  const img = blank(700, 460);
  // obvod: vnější 50..650 × 50..410, tloušťka 30
  fillRect(img, 50, 50, 250, 80); // horní stěna vlevo od okna
  fillRect(img, 350, 50, 650, 80); // horní stěna vpravo od okna
  fillRect(img, 50, 380, 650, 410);
  fillRect(img, 50, 50, 80, 410);
  fillRect(img, 620, 50, 650, 410);
  // okno 250..350: rám tenkými čarami
  line(img, 250, 58, 350, 58);
  line(img, 250, 72, 350, 72);
  // příčka x 394..406 od 80 do 380 s dveřmi y 200..290
  fillRect(img, 394, 80, 406, 200);
  fillRect(img, 394, 290, 406, 380);
  // dveřní křídlo a oblouk: závěs (406, 290), poloměr 90, otevírá doprava
  line(img, 406, 290, 496, 290);
  arc(img, 406, 290, 90, -90, 0);
  // nábytek: stůl a postel tenkými čarami
  for (const [x0, y0, x1, y1] of [
    [120, 150, 220, 150],
    [220, 150, 220, 230],
    [220, 230, 120, 230],
    [120, 230, 120, 150],
    [470, 120, 590, 120],
    [590, 120, 590, 330],
  ] as const)
    line(img, x0, y0, x1, y1, 2);
  // „text“: drobné plné tvary 4 px
  for (let i = 0; i < 6; i++) fillRect(img, 150 + i * 9, 300, 154 + i * 9, 312, 30);
  return img;
}
