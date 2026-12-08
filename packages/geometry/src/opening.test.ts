import { describe, expect, it } from 'vitest';
import {
  MIN_OPENING_WIDTH_MM,
  STANDARD_OPENING_WIDTHS_MM,
  openingEdges,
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
