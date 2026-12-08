import type { SlidingPanel } from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  addPanel,
  defaultPanels,
  flipSlideDirection,
  isSlidingKind,
  panelSpansMm,
  parsePanelWidth,
  removePanel,
  setPanelWidth,
  splitPanels,
  validatePanels,
} from './sliding';

const shares = (ps: SlidingPanel[]) => ps.map((p) => Math.round(p.share * 1000) / 1000);

describe('dělení posuvné stěny (HST, PSK)', () => {
  it('výchozí dělení jen pro HST a PSK: posuvný a fixní dílec napůl', () => {
    expect(isSlidingKind('liftSlide')).toBe(true);
    expect(isSlidingKind('tiltSlide')).toBe(true);
    expect(isSlidingKind('pocketDoor')).toBe(false);
    expect(defaultPanels('liftSlide')).toEqual([
      { share: 0.5, slide: 'end' },
      { share: 0.5, slide: null },
    ]);
    expect(defaultPanels('door')).toBeNull();
  });

  it('HST 4400: 1/3 posuvná, 2/3 fix', () => {
    const p = setPanelWidth(defaultPanels('liftSlide')!, 0, parsePanelWidth('1/3', 4400)!, 4400)!;
    expect(panelSpansMm(4400, p).map((s) => Math.round(s.endMm - s.startMm))).toEqual([1467, 2933]);
    expect(p[0]!.slide).toBe('end');
    expect(p[1]!.slide).toBeNull();
  });

  it('změna šířky dílce rozdělí zbytek mezi ostatní v poměru', () => {
    const p = setPanelWidth(splitPanels(4), 1, 1000, 4000)!;
    expect(shares(p)).toEqual([0.25, 0.25, 0.25, 0.25]);
    const q = setPanelWidth(splitPanels(3), 0, 2000, 4000)!;
    expect(shares(q)).toEqual([0.5, 0.25, 0.25]);
    // celá šířka nebo nula se odmítne, jediný dílec se nemění
    expect(setPanelWidth(splitPanels(2), 0, 4000, 4000)).toBeNull();
    expect(setPanelWidth(splitPanels(2), 0, 0, 4000)).toBeNull();
    expect(setPanelWidth(splitPanels(1), 0, 2000, 4000)).toBeNull();
  });

  it('zápis šířky: mm, zlomek i procenta', () => {
    expect(parsePanelWidth('1467', 4400)).toBe(1467);
    expect(parsePanelWidth('1467,5', 4400)).toBe(1467.5);
    expect(parsePanelWidth('2/3', 4500)).toBe(3000);
    expect(parsePanelWidth('25 %', 4000)).toBe(1000);
    expect(parsePanelWidth('abc', 4000)).toBeNull();
    expect(parsePanelWidth('1/0', 4000)).toBeNull();
  });

  it('rovnoměrné rozdělení, přidání a odebrání dílce', () => {
    expect(splitPanels(3).map((p) => p.slide)).toEqual(['end', null, null]);
    expect(shares(splitPanels(3))).toEqual([0.333, 0.333, 0.333]);
    // přidaný dílec vznikne rozpůlením posledního
    expect(shares(addPanel(splitPanels(2)))).toEqual([0.5, 0.25, 0.25]);
    // odebraný dílec přenechá šířku sousedovi
    expect(shares(removePanel(splitPanels(4), 1)!)).toEqual([0.5, 0.25, 0.25]);
    expect(shares(removePanel(splitPanels(4), 0)!)).toEqual([0.5, 0.25, 0.25]);
    expect(removePanel(splitPanels(1), 0)).toBeNull();
  });

  it('otočení směru posunu všech posuvných dílců', () => {
    const p: SlidingPanel[] = [
      { share: 0.25, slide: null },
      { share: 0.25, slide: 'start' },
      { share: 0.5, slide: 'end' },
    ];
    expect(flipSlideDirection(p).map((x) => x.slide)).toEqual([null, 'end', 'start']);
  });

  it('kontrola dělení', () => {
    expect(validatePanels('liftSlide', defaultPanels('liftSlide'))).toBeNull();
    expect(validatePanels('door', null)).toBeNull();
    expect(validatePanels('door', splitPanels(2))).toMatch(/jen/);
    expect(validatePanels('tiltSlide', null)).toMatch(/dílec/);
    expect(validatePanels('tiltSlide', [{ share: 0.6, slide: null }])).toMatch(/celou šířku/);
    expect(
      validatePanels('tiltSlide', [
        { share: 1.2, slide: null },
        { share: -0.2, slide: 'end' },
      ]),
    ).toMatch(/kladn/);
  });
});
