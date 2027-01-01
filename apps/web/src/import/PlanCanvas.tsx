import { useEffect, useRef, useState } from 'react';
import type { Point } from '@ed/core';

/** Plátno náhledu výkresu v mm: kolečko přiblíží, tažením se posouvá, klik vybere bod. */

const W = 640;
const H = 460;
const PAD = 16;
/** Dosah přichycení kliknutí k nabízenému bodu, px. */
const SNAP_PX = 14;

export interface CanvasLayer {
  path: Path2D;
  color: string;
  widthPx: number;
  fill?: boolean;
  /** Převod souřadnic vrstvy na souřadnice plátna (mm). */
  transform?: DOMMatrix2DInit;
}
export interface CanvasMark extends Point {
  color: string;
  radiusPx: number;
  text?: string;
}
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function boundsOf(points: readonly Point[], marginMm: number): Bounds {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    b.x0 = Math.min(b.x0, p.x - marginMm);
    b.y0 = Math.min(b.y0, p.y - marginMm);
    b.x1 = Math.max(b.x1, p.x + marginMm);
    b.y1 = Math.max(b.y1, p.y + marginMm);
  }
  return points.length ? b : { x0: 0, y0: 0, x1: 1000, y1: 1000 };
}

export function PlanCanvas(props: {
  label: string;
  testId: string;
  bounds: Bounds;
  layers: readonly CanvasLayer[];
  marks: readonly CanvasMark[];
  /** Body, ke kterým se výběr přichytí (rohy). */
  snap?: readonly Point[];
  onPick?: ((p: Point) => void) | undefined;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { bounds: b, layers, marks } = props;
  const fit = Math.min((W - 2 * PAD) / (b.x1 - b.x0), (H - 2 * PAD) / (b.y1 - b.y0));
  const home = {
    s: fit,
    tx: W / 2 - ((b.x0 + b.x1) / 2) * fit,
    ty: H / 2 - ((b.y0 + b.y1) / 2) * fit,
  };
  const key = [b.x0, b.y0, b.x1, b.y1].join();
  const [moved, setMoved] = useState<{ key: string; v: typeof home } | null>(null);
  const view = moved?.key === key ? moved.v : home;
  const current = useRef({ view, key, home });
  current.current = { view, key, home };
  const drag = useRef<{ x: number; y: number; v: typeof home; moved: boolean } | null>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    // kolečko musí jít zastavit, React ho registruje pasivně
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      const y = ((e.clientY - r.top) / r.height) * H;
      const { view: v, key: k, home: h } = current.current;
      const s = Math.max(h.s / 2, Math.min(h.s * 200, v.s * (e.deltaY < 0 ? 1.25 : 0.8)));
      const q = s / v.s;
      setMoved({ key: k, v: { s, tx: x - (x - v.tx) * q, ty: y - (y - v.ty) * q } });
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const ratio = ref.current!.width / W;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    for (const l of layers) {
      ctx.setTransform(view.s * ratio, 0, 0, view.s * ratio, view.tx * ratio, view.ty * ratio);
      const m = l.transform;
      if (m) ctx.transform(m.a!, m.b!, m.c!, m.d!, m.e!, m.f!);
      if (l.fill) {
        ctx.fillStyle = l.color;
        ctx.fill(l.path);
      } else {
        ctx.strokeStyle = l.color;
        ctx.lineWidth = l.widthPx / (view.s * Math.hypot(m?.a ?? 1, m?.b ?? 0));
        ctx.stroke(l.path);
      }
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.font = 'bold 12px sans-serif';
    for (const m of marks) {
      const [x, y] = [m.x * view.s + view.tx, m.y * view.s + view.ty];
      ctx.beginPath();
      ctx.arc(x, y, m.radiusPx, 0, 2 * Math.PI);
      ctx.fillStyle = m.color;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      if (m.text) ctx.fillText(m.text, x + m.radiusPx + 2, y - m.radiusPx);
    }
  }, [layers, marks, view.s, view.tx, view.ty]);

  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const pick = (px: Point) => {
    const p = { x: (px.x - view.tx) / view.s, y: (px.y - view.ty) / view.s };
    let best = p;
    let reach = SNAP_PX / view.s;
    for (const q of props.snap ?? []) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < reach) [best, reach] = [q, d];
    }
    props.onPick?.(best);
  };

  return (
    <canvas
      ref={ref}
      className="import-canvas plan-canvas"
      role="img"
      aria-label={props.label}
      data-testid={props.testId}
      width={W * 2}
      height={H * 2}
      style={{ cursor: props.onPick ? 'crosshair' : 'grab' }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { ...at(e), v: view, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const p = at(e);
        if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 4) return;
        d.moved = true;
        setMoved({ key, v: { ...d.v, tx: d.v.tx + p.x - d.x, ty: d.v.ty + p.y - d.y } });
      }}
      onPointerUp={(e) => {
        if (drag.current && !drag.current.moved && props.onPick) pick(at(e));
        drag.current = null;
      }}
      onPointerCancel={() => (drag.current = null)}
    />
  );
}
