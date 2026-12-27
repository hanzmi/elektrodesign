import type Konva from 'konva';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type View, coversCanvas, INITIAL_VIEW, viewTransform } from './view';

/** Dokud překreslení trvá nejvýš tolik ms, kreslí se půdorys přesně v každém kroku gesta. */
const LIVE_MS = 8;
/** Přesné překreslení po poslední změně pohledu. */
const SETTLE_MS = 120;
/** Odkryje-li gesto prázdný okraj, překreslí se i během něj, ale jen v tomto odstupu. */
const REFRESH_MS = 200;

/**
 * Pohled na půdorys. `view` platí vždy (převod souřadnic, plovoucí lišty), `drawn` je pohled, pro
 * který je nakreslené plátno. U velkého projektu trvá překreslení déle než snímek, proto se během
 * posouvání a zoomu hotový obraz jen posune a zvětší (CSS) a přesně se překreslí po gestu.
 */
export function usePlanView(stageRef: RefObject<Konva.Stage | null>, size: Size) {
  const [state, setState] = useState({ view: INITIAL_VIEW, drawn: INITIAL_VIEW });
  const { view, drawn } = state;
  const started = useRef(0);
  const cost = useRef(0);
  const drawnAt = useRef(0);

  /** Skok na pohled (celý půdorys, nález): nakreslí se hned. */
  const setView = useCallback((next: View | ((v: View) => View)) => {
    started.current = performance.now();
    setState((s) => {
      const v = typeof next === 'function' ? next(s.view) : next;
      return { view: v, drawn: v };
    });
  }, []);

  /** Krok gesta (kolečko, tažení). */
  const moveView = (next: View) => {
    const now = performance.now();
    started.current = now;
    const live =
      cost.current <= LIVE_MS ||
      (!coversCanvas(viewTransform(drawn, next), size) &&
        now - drawnAt.current > Math.max(REFRESH_MS, 4 * cost.current));
    setState((s) => ({ view: next, drawn: live ? next : s.drawn }));
  };

  /** Dokreslí plátno do platného pohledu; před kliknutím, aby zásah odpovídal obrazu. */
  const settle = useCallback(() => {
    started.current = performance.now();
    setState((s) => (s.drawn === s.view ? s : { view: s.view, drawn: s.view }));
  }, []);

  useLayoutEffect(() => {
    // kreslí se hned, aby se posun obrazu zrušil ve stejném snímku, ve kterém je plátno nové
    for (const layer of stageRef.current?.getLayers() ?? []) layer.draw();
    drawnAt.current = performance.now();
    cost.current = started.current ? drawnAt.current - started.current : 0;
  }, [drawn]);

  useLayoutEffect(() => {
    const { x, y, k } = viewTransform(drawn, view);
    const css = view === drawn ? '' : `translate(${x}px, ${y}px) scale(${k})`;
    for (const layer of stageRef.current?.getLayers() ?? []) {
      const { style } = layer.getNativeCanvasElement();
      style.transformOrigin = '0 0';
      style.transform = css;
    }
  }, [view, drawn]);

  useEffect(() => {
    if (view === drawn) return;
    const timer = setTimeout(settle, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [view, drawn, settle]);

  return { view, drawn, setView, moveView, settle };
}

interface Size {
  width: number;
  height: number;
}
