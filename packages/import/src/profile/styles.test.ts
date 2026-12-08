import { describe, expect, it } from 'vitest';
import type { PdfPage, PdfPath, PdfStyle } from '../pdf/types';
import {
  classifyPage,
  groupStyles,
  isSheetFrame,
  pickProfile,
  profileCoverage,
  profileFit,
  setStyleClass,
  styleKey,
  type ImportProfile,
} from './styles';

const WALL: PdfStyle = { widthPt: 1.4173, stroke: '#000000', fill: null, dash: [], layer: null };
const THIN: PdfStyle = {
  widthPt: 0.3685,
  stroke: '#a0a0a0',
  fill: null,
  dash: [2, 1],
  layer: 'Kóty',
};
const FILL: PdfStyle = { widthPt: 0, stroke: null, fill: '#ffffff', dash: [], layer: null };

let n = 0;
const line = (style: PdfStyle, x1: number, y1: number, x2: number, y2: number): PdfPath => ({
  index: n++,
  segments: [{ kind: 'line', a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }],
  closed: false,
  style,
});
const rect = (style: PdfStyle, x1: number, y1: number, x2: number, y2: number): PdfPath => ({
  index: n++,
  segments: [
    { kind: 'line', a: { x: x1, y: y1 }, b: { x: x2, y: y1 } },
    { kind: 'line', a: { x: x2, y: y1 }, b: { x: x2, y: y2 } },
    { kind: 'line', a: { x: x2, y: y2 }, b: { x: x1, y: y2 } },
    { kind: 'line', a: { x: x1, y: y2 }, b: { x: x1, y: y1 } },
  ],
  closed: true,
  style,
});

const page: PdfPage = {
  widthPt: 1000,
  heightPt: 700,
  generator: null,
  texts: [],
  paths: [
    rect(WALL, 5, 5, 995, 695), // rámeček listu
    line(WALL, 100, 100, 400, 100),
    line(WALL, 100, 110, 400, 110),
    line(THIN, 100, 150, 400, 150),
    rect(FILL, 120, 120, 130, 130),
  ],
};

describe('stylový klíč a skupiny', () => {
  it('klíč = tloušťka na 0,01 pt + obrys + výplň + čárkování + vrstva', () => {
    expect(styleKey(WALL)).toBe('1.42|#000000|-|-|');
    expect(styleKey(THIN)).toBe('0.37|#a0a0a0|-|2,1|Kóty');
    expect(styleKey(FILL)).toBe('0.00|-|#ffffff|-|');
    // drobné rozdíly tloušťky pod 0,01 pt jsou týž styl
    expect(styleKey({ ...WALL, widthPt: 1.4201 })).toBe(styleKey(WALL));
  });

  it('rámeček listu se pozná podle rozsahu přes ≥ 90 % listu', () => {
    expect(isSheetFrame(page.paths[0]!, page)).toBe(true);
    expect(isSheetFrame(page.paths[1]!, page)).toBe(false);
  });

  it('seskupí cesty podle stylu, rámeček vynechá, seřadí podle počtu', () => {
    const groups = groupStyles(page);
    expect(groups.map((g) => [g.key, g.count])).toEqual([
      ['1.42|#000000|-|-|', 2],
      ['0.37|#a0a0a0|-|2,1|Kóty', 1],
      ['0.00|-|#ffffff|-|', 1],
    ]);
    expect(groups[0]!.pathIndices).toEqual([page.paths[1]!.index, page.paths[2]!.index]);
    expect(groups[0]!.style).toEqual(WALL);
  });
});

describe('importní profil', () => {
  const empty: ImportProfile = { id: 'p1', name: 'Test', styleRules: [], wallThicknessesMm: [] };

  it('přiřazení třídy stylu je neměnné a přepíše předchozí', () => {
    const a = setStyleClass(empty, '1.42|#000000|-|-|', 'wall');
    const b = setStyleClass(a, '1.42|#000000|-|-|', 'ignore');
    expect(empty.styleRules).toEqual([]);
    expect(a.styleRules).toEqual([{ key: '1.42|#000000|-|-|', class: 'wall' }]);
    expect(b.styleRules).toEqual([{ key: '1.42|#000000|-|-|', class: 'ignore' }]);
    expect(setStyleClass(b, '1.42|#000000|-|-|', null).styleRules).toEqual([]);
  });

  it('roztřídí cesty podle profilu; nepřiřazené styly vrátí zvlášť', () => {
    const profile = setStyleClass(
      setStyleClass(empty, styleKey(WALL), 'wall'),
      styleKey(FILL),
      'hatch',
    );
    const r = classifyPage(page, profile);
    expect(r.byClass.wall.map((p) => p.index)).toEqual([
      page.paths[1]!.index,
      page.paths[2]!.index,
    ]);
    expect(r.byClass.hatch).toHaveLength(1);
    expect(r.byClass.opening).toEqual([]);
    expect(r.unclassified.map((g) => g.key)).toEqual([styleKey(THIN)]);
    expect(r.frames.map((p) => p.index)).toEqual([page.paths[0]!.index]);
  });

  it('pokrytí = podíl cest se známým stylem; vybere nejlépe pokrývající profil', () => {
    const groups = groupStyles(page);
    const wallOnly = setStyleClass(empty, styleKey(WALL), 'wall');
    const all = setStyleClass(
      setStyleClass(wallOnly, styleKey(THIN), 'dimension'),
      styleKey(FILL),
      'ignore',
    );
    expect(profileCoverage(wallOnly, groups)).toBeCloseTo(0.5);
    expect(profileCoverage(all, groups)).toBe(1);
    expect(pickProfile([wallOnly, { ...all, id: 'p2' }], groups)?.id).toBe('p2');
    // profil, jehož styly na stránce skoro nejsou, se nenabídne
    const foreign = setStyleClass(setStyleClass(wallOnly, 'a', 'wall'), 'b', 'wall');
    expect(profileFit(foreign, groups)).toBeCloseTo(1 / 3);
    expect(pickProfile([foreign], groups)).toBeNull();
    // ani profil z jiného programu
    const allplan = { ...all, generator: 'ALLPLAN' };
    expect(pickProfile([allplan], groups, 'ALLPLAN 2026')).toBe(allplan);
    expect(pickProfile([allplan], groups, 'ArchiCAD 28')).toBeNull();
    expect(pickProfile([allplan], groups, null)).toBe(allplan);
  });
});
