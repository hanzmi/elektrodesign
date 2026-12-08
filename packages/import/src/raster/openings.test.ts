import { describe, expect, it } from 'vitest';
import { proposeRasterImport } from './openings';
import { arc, blank, fillRect, flatImage, line } from './synthetic';

describe('rastr: otvory z mezer a místnosti', () => {
  const r = proposeRasterImport(flatImage(), { mmPerPx: 10 });
  /** Závěs a špička křídla ve světových souřadnicích (mm). */
  const world = (i: number) => {
    const o = r.openings[i]!;
    const w = r.walls.walls[o.wall]!;
    const a = r.walls.nodes[w.start]!;
    const b = r.walls.nodes[w.end]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const at = (d: number) => ({ x: a.x + u.x * d, y: a.y + u.y * d });
    const hingeD =
      o.swing?.hinge === 'end' ? o.offsetMm + o.widthMm / 2 : o.offsetMm - o.widthMm / 2;
    // „right“ = kladná kolmice (−u.y, u.x) jako u PDF
    const n = o.swing?.side === 'right' ? { x: -u.y, y: u.x } : { x: u.y, y: -u.x };
    return { center: at(o.offsetMm), hinge: at(hingeD), n };
  };

  it('okno v obvodové stěně, dveře s obloukem v příčce', () => {
    expect(r.openings.map((o) => o.kind).sort()).toEqual(['door', 'window']);
    const wi = r.openings.findIndex((o) => o.kind === 'window');
    expect(world(wi).center).toEqual({ x: 3000, y: 650 });
    expect(r.openings[wi]!.widthMm).toBe(1000);
    expect(r.openings[wi]!.swing).toBeNull();

    const di = r.openings.findIndex((o) => o.kind === 'door');
    const d = world(di);
    expect(r.openings[di]!.widthMm).toBe(900);
    expect(d.center).toEqual({ x: 4000, y: 2450 });
    // závěs dole (y 2900), křídlo se otevírá doprava (+x)
    expect(d.hinge.y).toBeCloseTo(2900, 0);
    expect(d.n.x).toBeCloseTo(1, 5);
    expect(r.openings.every((o) => o.code === null && o.blindCode === null)).toBe(true);
  });

  it('místnosti: dvě uzavřené oblasti bez čísla', () => {
    expect(r.rooms.map((x) => x.areaM2).sort((a, b) => a - b)).toEqual([6.42, 9.42]);
    expect(r.rooms.every((x) => x.number === '' && x.confidence < 0.5)).toBe(true);
  });

  it('vnitřní mezera bez oblouku = dveře bez směru s varováním', () => {
    const img = flatImage();
    fillRect(img, 300, 100, 500, 380, 255); // smaže oblouk i křídlo (nábytek vpravo zůstane)
    fillRect(img, 394, 80, 406, 200);
    fillRect(img, 394, 290, 406, 380);
    const q = proposeRasterImport(img, { mmPerPx: 10 });
    const door = q.openings.find((o) => o.kind === 'door')!;
    expect(door.swing).toBeNull();
    expect(q.warnings).toContainEqual(
      expect.objectContaining({ kind: 'doorWithoutSwing', wall: door.wall }),
    );
  });

  it('dvoukřídlé dveře: dva menší oblouky od obou konců mezery', () => {
    const img = flatImage();
    fillRect(img, 407, 100, 500, 300, 255); // pryč jednokřídlé dveře (příčka zůstane)
    arc(img, 406, 200, 45, 0, 90);
    arc(img, 406, 290, 45, -90, 0);
    // 20 mm/px: mezera 90 px = 1 800 mm (dvoukřídlé dveře jen u širokých otvorů)
    const q = proposeRasterImport(img, { mmPerPx: 20 });
    const door = q.openings.find((o) => o.widthMm === 1800)!;
    expect(door.kind).toBe('door');
    expect(door.swing).not.toBeNull();
    expect(q.warnings.filter((w) => w.kind === 'doorWithoutSwing')).toEqual([]);
  });

  it('dvoukřídlé dveře s pootevřeným křídlem: čára křídla a oblouk jen do jeho úhlu', () => {
    const img = flatImage();
    fillRect(img, 407, 100, 500, 300, 255);
    // horní křídlo otevřené na 45°, dolní na 90° (jako prosklené dveře na terasu)
    line(img, 406, 200, 438, 232);
    arc(img, 406, 200, 45, 45, 90);
    line(img, 406, 290, 451, 290);
    arc(img, 406, 290, 45, -90, 0);
    const q = proposeRasterImport(img, { mmPerPx: 20 });
    const door = q.openings.find((o) => o.widthMm === 1800)!;
    expect(door.kind).toBe('door');
    expect(door.swing).not.toBeNull();
  });

  it('prázdný obrázek: žádné stěny, nic nespadne', () => {
    const q = proposeRasterImport(blank(200, 100), { mmPerPx: 10 });
    expect(q.walls.walls).toEqual([]);
    expect(q.openings).toEqual([]);
  });
});
