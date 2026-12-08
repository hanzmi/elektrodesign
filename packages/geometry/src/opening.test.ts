import { describe, expect, it } from 'vitest';
import {
  MIN_OPENING_WIDTH_MM,
  STANDARD_OPENING_WIDTHS_MM,
  moveOpeningAlongWall,
  openingEdges,
  openingSpanLayout,
  resizeOpeningEdge,
} from './opening';

// stěna 5000 mm, okno 1200 mm se středem 2500 mm → kraje 1900 a 3100
const base = { wallLengthMm: 5000, offsetMm: 2500, widthMm: 1200 };

describe('úchyty otvoru', () => {
  it('kraje otvoru měřené od počátku stěny', () => {
    expect(openingEdges(base)).toEqual({ startMm: 1900, endMm: 3100 });
  });

  it('tažení koncového kraje mění šířku, počáteční kraj zůstává', () => {
    expect(resizeOpeningEdge({ ...base, edge: 'end', positionMm: 3500 })).toEqual({
      offsetMm: 2700,
      widthMm: 1600,
    });
  });

  it('tažení počátečního kraje mění šířku, koncový kraj zůstává', () => {
    expect(resizeOpeningEdge({ ...base, edge: 'start', positionMm: 2100 })).toEqual({
      offsetMm: 2600,
      widthMm: 1000,
    });
  });

  it('zaokrouhlí kraj na krok (výchozí 10 mm)', () => {
    expect(resizeOpeningEdge({ ...base, edge: 'end', positionMm: 3504.6 })).toEqual({
      offsetMm: 2700,
      widthMm: 1600,
    });
    expect(resizeOpeningEdge({ ...base, edge: 'end', positionMm: 3504.6, stepMm: 1 })).toEqual({
      offsetMm: 2702.5,
      widthMm: 1605,
    });
  });

  it('nepřesáhne konec ani začátek stěny', () => {
    expect(resizeOpeningEdge({ ...base, edge: 'end', positionMm: 9000 })).toEqual({
      offsetMm: 3450,
      widthMm: 3100,
    });
    expect(resizeOpeningEdge({ ...base, edge: 'start', positionMm: -400 })).toEqual({
      offsetMm: 1550,
      widthMm: 3100,
    });
  });

  it('zapadne do standardní šířky v toleranci, protější kraj zůstává', () => {
    const door = { wallLengthMm: 5000, offsetMm: 1000, widthMm: 800 }; // kraje 600–1400
    const snap = { snapWidthsMm: STANDARD_OPENING_WIDTHS_MM, snapTolMm: 30 };
    // 1400 → 1515 dává 915 mm, zapadne na 900
    expect(resizeOpeningEdge({ ...door, ...snap, edge: 'end', positionMm: 1515 })).toEqual({
      offsetMm: 1050,
      widthMm: 900,
    });
    // počáteční kraj na 375 dává 1025 mm, zapadne na 1000 (kraj na 400)
    expect(resizeOpeningEdge({ ...door, ...snap, edge: 'start', positionMm: 375 })).toEqual({
      offsetMm: 900,
      widthMm: 1000,
    });
    // 950 mm je mimo toleranci → zůstane
    expect(resizeOpeningEdge({ ...door, ...snap, edge: 'end', positionMm: 1550 })).toEqual({
      offsetMm: 1075,
      widthMm: 950,
    });
  });

  it('standardní šířku nepoužije, když by přesáhla stěnu', () => {
    const door = { wallLengthMm: 990, offsetMm: 400, widthMm: 800 }; // kraje 0–800
    expect(
      resizeOpeningEdge({
        ...door,
        snapWidthsMm: STANDARD_OPENING_WIDTHS_MM,
        snapTolMm: 30,
        edge: 'end',
        positionMm: 980,
      }),
    ).toEqual({ offsetMm: 490, widthMm: 980 });
  });

  it('nepůjde zúžit pod minimum ani přetáhnout přes protější kraj', () => {
    expect(resizeOpeningEdge({ ...base, edge: 'end', positionMm: 1000 })).toEqual({
      offsetMm: 1900 + MIN_OPENING_WIDTH_MM / 2,
      widthMm: MIN_OPENING_WIDTH_MM,
    });
    expect(resizeOpeningEdge({ ...base, edge: 'start', positionMm: 4000 })).toEqual({
      offsetMm: 3100 - MIN_OPENING_WIDTH_MM / 2,
      widthMm: MIN_OPENING_WIDTH_MM,
    });
  });
});

describe('úchyty a posun se zastaví o sousední otvor', () => {
  const occupied = [
    { startMm: 500, endMm: 1400 },
    { startMm: 3600, endMm: 4400 },
  ];

  it('koncový kraj nepřejede začátek souseda', () => {
    expect(resizeOpeningEdge({ ...base, occupied, edge: 'end', positionMm: 4000 })).toEqual({
      offsetMm: 2750,
      widthMm: 1700,
    });
  });

  it('počáteční kraj nepřejede konec souseda', () => {
    expect(resizeOpeningEdge({ ...base, occupied, edge: 'start', positionMm: 900 })).toEqual({
      offsetMm: 2250,
      widthMm: 1700,
    });
  });

  it('zapadnutí na standardní šířku se neuplatní, pokud by zasáhlo do souseda', () => {
    const door = { wallLengthMm: 5000, offsetMm: 1000, widthMm: 600 }; // 700–1300
    const near = [{ startMm: 1690, endMm: 2500 }];
    expect(
      resizeOpeningEdge({
        ...door,
        occupied: near,
        snapWidthsMm: STANDARD_OPENING_WIDTHS_MM,
        snapTolMm: 30,
        edge: 'end',
        positionMm: 1680,
      }),
    ).toEqual({ offsetMm: 1190, widthMm: 980 });
  });

  it('posun podél stěny skočí do nejbližší volné mezery', () => {
    const span = { wallLengthMm: 5000, widthMm: 800, occupied };
    expect(moveOpeningAlongWall({ ...span, positionMm: 1500 })).toBe(1800);
    // mezera 4400–5000 je na 800 mm úzká → zůstane v mezeře 1400–3600
    expect(moveOpeningAlongWall({ ...span, positionMm: 4100 })).toBe(3200);
    expect(moveOpeningAlongWall({ ...span, widthMm: 1000, positionMm: 500 })).toBe(1900);
  });
});

describe('rozvržení otvoru s pouzdrem', () => {
  it('pouzdro zdvojí obsazený úsek a posune střed otvoru od pouzdra', () => {
    const swing = (hinge: 'start' | 'end') => ({ hinge, side: 'left' as const });
    expect(openingSpanLayout({ kind: 'door', widthMm: 800, swing: swing('start') })).toEqual({
      spanWidthMm: 800,
      centerShiftMm: 0,
    });
    expect(openingSpanLayout({ kind: 'pocketDoor', widthMm: 800, swing: swing('start') })).toEqual({
      spanWidthMm: 1600,
      centerShiftMm: 400,
    });
    expect(openingSpanLayout({ kind: 'pocketDoor', widthMm: 800, swing: swing('end') })).toEqual({
      spanWidthMm: 1600,
      centerShiftMm: -400,
    });
  });
});
