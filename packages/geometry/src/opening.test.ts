import { describe, expect, it } from 'vitest';
import { MIN_OPENING_WIDTH_MM, openingEdges, resizeOpeningEdge } from './opening';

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
