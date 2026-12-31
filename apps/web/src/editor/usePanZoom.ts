import type { Point } from '@ed/core';
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import { type View, zoomAt } from './view';

export const ZOOM_STEP = 1.5;
/** Měřítka kreslení: při přiblížení se výkres překreslí, aby značky a písmo zůstaly čitelné. */
const SCALES = [1, 1.5, 2.5, 4, 6, 9, 12.5, 18, 25, 35, 50, 70, 100, 140, 200, 280, 400];
/** Cílová velikost milimetru papíru na obrazovce, px. */
const PAPER_PX = 5;
export const drawingScale = (view: View) =>
  SCALES.reduce((a, b) =>
    Math.abs(Math.log((view.scale * b) / PAPER_PX)) <
    Math.abs(Math.log((view.scale * a) / PAPER_PX))
      ? b
      : a,
  );
export interface Size {
  width: number;
  height: number;
}
/** Velikost plochy výkresu, sleduje otočení telefonu i údaje pod výkresem. */
export function useBoxSize(box: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() =>
      setSize({ width: el.clientWidth, height: el.clientHeight }),
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [box]);
  return size;
}

/** Výkres jen ke čtení: posun prstem, přiblížení dvěma, kolečko, šipky a klepnutí. */
export function usePanZoom(
  box: RefObject<HTMLElement | null>,
  size: Size,
  view: View | null,
  setView: (v: View) => void,
  {
    onTap,
    onEscape,
  }: {
    onTap?: (px: Point) => void;
    onEscape?: () => void;
  } = {},
) {
  const zoom = (factor: number, at = { x: size.width / 2, y: size.height / 2 }) =>
    view && setView(zoomAt(view, at, factor));
  const pan = (x: number, y: number) => view && setView({ ...view, x: view.x + x, y: view.y + y });
  const touch = useRef({ points: new Map<number, Point>(), moved: 0 });
  const latest = useRef({ zoom });
  latest.current = { zoom };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  useEffect(() => {
    const el = box.current!;
    // React připojuje kolečko pasivně, stránka by se posouvala s výkresem
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      latest.current.zoom(Math.exp(-(e.deltaMode ? e.deltaY * 40 : e.deltaY) / 500), local(e));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const keys: Record<string, (() => void) | undefined> = {
    ArrowLeft: () => pan(60, 0),
    ArrowRight: () => pan(-60, 0),
    ArrowUp: () => pan(0, 60),
    ArrowDown: () => pan(0, -60),
    '+': () => zoom(ZOOM_STEP),
    '-': () => zoom(1 / ZOOM_STEP),
    Escape: onEscape,
  };
  return {
    zoom,
    handlers: {
      onKeyDown: (e: KeyboardEvent) => {
        const step = keys[e.key];
        if (!step || e.target !== e.currentTarget) return;
        e.preventDefault();
        step();
      },
      onPointerDown: (e: PointerEvent) => {
        if (e.button) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const s = touch.current;
        if (!s.points.size) s.moved = 0;
        s.points.set(e.pointerId, local(e));
      },
      onPointerMove: (e: PointerEvent) => {
        const s = touch.current;
        const old = s.points.get(e.pointerId);
        if (!old) return;
        const now = local(e);
        const other = [...s.points].find(([id]) => id !== e.pointerId)?.[1];
        if (!other) {
          s.points.set(e.pointerId, now);
          s.moved += Math.hypot(now.x - old.x, now.y - old.y);
          if (s.moved > 8) pan(now.x - old.x, now.y - old.y);
          return;
        }
        // druhý prst drží místo, kolem kterého se přibližuje
        s.moved = Infinity;
        const gap = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y);
        if (gap(old) < 10 || gap(now) < 10) return;
        s.points.set(e.pointerId, now);
        zoom(gap(now) / gap(old), other);
      },
      onPointerUp: (e: PointerEvent) => {
        const s = touch.current;
        if (!s.points.delete(e.pointerId) || s.points.size || s.moved > 8) return;
        onTap?.(local(e));
      },
      onPointerCancel: (e: PointerEvent) => {
        touch.current.points.delete(e.pointerId);
      },
    },
  };
}
