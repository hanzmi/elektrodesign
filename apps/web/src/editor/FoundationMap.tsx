import type { Id, Point } from '@ed/core';
import type { FoundationLevel, FoundationPlan } from '@ed/geometry';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AddRegular,
  SubtractRegular,
  TargetRegular,
  FullScreenMaximizeRegular,
} from '@fluentui/react-icons';
import { fitView, toWorld, zoomAt, type View } from './view';

const points = (poly: Point[]) => poly.map((p) => p.x + ',' + p.y).join(' ');
const routeColor = (type: string) =>
  type === 'earthing'
    ? '#98600a'
    : type === 'waste'
      ? '#9c4a26'
      : type === 'water'
        ? '#1672c5'
        : '#7855ad';

// Při oddálení ponecháme čitelné číslo. Celý název se ukáže po přiblížení.
function RoomLabel({
  room: r,
  px,
}: {
  room: FoundationPlan['floors'][number]['rooms'][number];
  px: number;
}) {
  if (!r.at) return null;
  const x = r.at.x,
    y = r.at.y;
  let space = Infinity;
  for (let i = 0; i < r.polygon.length; i++) {
    const a = r.polygon[i]!,
      b = r.polygon[(i + 1) % r.polygon.length]!;
    if (a.y > y === b.y > y) continue;
    space = Math.min(space, Math.abs(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y) - x));
  }
  const width = (2 * space) / px - 6;
  const label = r.name.length * 7 <= width ? r.name : r.number;
  if (!label || label.length * 7 > width) return null;
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      dominantBaseline="central"
      fill="#33465d"
      fontSize={px * 12}
    >
      <title>{r.name}</title>
      {label}
    </text>
  );
}

function Drawing({
  plan,
  level,
  px,
  selected,
  earth = false,
}: {
  plan: FoundationPlan;
  level: FoundationLevel;
  px: number;
  selected: Id | null;
  earth?: boolean;
}) {
  const floor = plan.floors.find((f) => f.floorId === level.floorId);
  const foreground = level.kind === 'floor';
  const strips = level.kind === 'strips';
  return (
    <>
      {foreground &&
        floor?.outlines.map((polygon, i) => (
          <polygon key={i} points={points(polygon)} fill="white" />
        ))}
      {foreground &&
        floor?.walls.map((w) => <polygon key={w.id} points={points(w.polygon)} fill="#42586a" />)}
      {foreground && floor?.rooms.map((r) => <RoomLabel key={r.id} room={r} px={px} />)}
      {(level.kind === 'slab' || level.kind === 'layers') &&
        plan.polygons.map((poly, i) => (
          <polygon
            key={i}
            points={points(poly)}
            fill={level.kind === 'layers' ? 'url(#base-gravel)' : '#8cb9d180'}
            stroke="#55788d"
            strokeWidth={px * 2}
          />
        ))}
      {strips &&
        plan.pieces.map((piece, i) => (
          <polygon
            key={i}
            points={points(piece.polygon)}
            data-strip-id={piece.stripId}
            fill={selected === piece.stripId ? '#00ab9b' : '#9db8c6'}
            stroke={selected === piece.stripId ? '#00675c' : '#556e82'}
            strokeWidth={px * 1.25}
          />
        ))}
      {plan.routes
        .filter((r) =>
          earth
            ? r.discipline === 'earthing'
            : strips
              ? r.medium === 'electrode'
              : level.kind === 'services'
                ? r.below && r.discipline !== 'earthing'
                : false,
        )
        .map((r) => {
          const c = routeColor(r.discipline);
          return (
            <g key={r.id}>
              <title>
                {r.label} · {r.a.zMm} → {r.b.zMm} mm
              </title>
              <line x1={r.a.x} y1={r.a.y} x2={r.b.x} y2={r.b.y} stroke={c} strokeWidth={px * 3} />
              {[r.a, r.b].map((p, i) => (
                <circle
                  key={i}
                  cx={p.x}
                  cy={p.y}
                  r={px * 3.5}
                  fill="white"
                  stroke={c}
                  strokeWidth={px * 2}
                />
              ))}
            </g>
          );
        })}
    </>
  );
}

/** Jediný pohled v souřadnicích projektu. Změna úrovně nikdy nevolá nové přizpůsobení. */
export function FoundationMap({
  plan,
  level,
  overlay,
  pin,
  onPin,
  selected,
  onSelect,
  earth,
  draft,
  toggleWall,
  opacity,
}: {
  plan: FoundationPlan;
  level: FoundationLevel;
  overlay: FoundationLevel | undefined;
  pin: Point | null;
  onPin: (v: Point | null) => void;
  selected: Id | null;
  onSelect: (v: Id | null) => void;
  earth: boolean;
  draft: Id[] | null;
  toggleWall: (id: Id) => void;
  opacity: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [manual, setManual] = useState<View | null>(null);
  const [picking, setPicking] = useState(false);
  const drag = useRef<{
    start: Point;
    view: View;
    id: number;
    strip: Id | null;
    wall: Id | null;
    moved: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const el = svg.current!;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      // Po otočení telefonu nebo přepnutí z desktopu se původní výřez nemusí vejít.
      if (lastWidth && Math.abs(el.clientWidth - lastWidth) > lastWidth / 4) setManual(null);
      lastWidth = el.clientWidth;
      setSize({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const bounds = useMemo(
    () => [
      ...plan.floors.flatMap((f) => f.walls.flatMap((w) => w.polygon)),
      ...plan.polygons.flat(),
      ...plan.pieces.flatMap((x) => x.polygon),
      ...plan.routes
        .filter((r) => r.below || r.discipline === 'earthing')
        .flatMap((r) => [r.a, r.b]),
    ],
    [plan],
  );
  const fit = useMemo(() => fitView(bounds, size.width, size.height, 36), [bounds, size]);
  const view = manual ?? fit;
  const px = 1 / view.scale;
  const position = (ev: { clientX: number; clientY: number }) => {
    const rect = svg.current!.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  };
  useEffect(() => {
    const element = svg.current!;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey || !e.deltaY) return;
      e.preventDefault();
      const at = position(e);
      setManual((v) => zoomAt(v ?? fit, at, e.deltaY < 0 ? 1.15 : 1 / 1.15));
    }
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [fit]);
  const zoom = (factor: number) =>
    setManual(zoomAt(view, { x: size.width / 2, y: size.height / 2 }, factor));
  const empty = !bounds.length;
  return (
    <div className="base-map">
      <svg
        ref={svg}
        aria-label="Půdorys vybrané úrovně"
        data-testid="base-map"
        className={picking ? 'pick' : ''}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          const strip = (e.target as SVGElement).dataset['stripId'] as Id | undefined;
          const wall = (e.target as SVGElement).dataset['wallId'] as Id | undefined;
          drag.current = {
            wall: wall ?? null,
            id: e.pointerId,
            start: position(e),
            view,
            strip: strip ?? null,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const p = position(e),
            dx = p.x - d.start.x,
            dy = p.y - d.start.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          d.moved = true;
          setManual({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          drag.current = null;
          if (d.moved) return;
          if (picking) {
            onPin(toWorld(view, position(e)));
            setPicking(false);
          } else if (draft !== null) {
            if (d.wall) toggleWall(d.wall);
          } else if (level.kind === 'strips' && !earth) onSelect(d.strip);
        }}
      >
        <defs>
          <pattern id="base-gravel" patternUnits="userSpaceOnUse" width={px * 20} height={px * 18}>
            <rect width="100%" height="100%" fill="#ede2c9" />
            <path
              d="M1 7l4-3 3 3-4 3ZM10 13l4-5 4 4-2 4Z"
              transform={`scale(${px})`}
              fill="none"
              stroke="#b09b74"
              strokeWidth=".8"
            />
          </pattern>
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          <Drawing plan={plan} level={level} px={px} selected={selected} earth={earth} />
          {overlay && (
            <g opacity={opacity} pointerEvents="none" data-testid="base-overlay">
              <Drawing plan={plan} level={overlay} px={px} selected={null} />
            </g>
          )}
          {draft !== null &&
            plan.floors
              .find((f) => f.floorId === level.floorId)
              ?.walls.map((w) => {
                const picked = draft.includes(w.id);
                return (
                  <polygon
                    key={w.id}
                    points={points(w.polygon)}
                    data-wall-id={w.id}
                    data-picked={picked}
                    fill={picked ? '#009d8e' : '#d6e0e5'}
                    fillOpacity={picked ? 0.8 : 0.65}
                    stroke={picked ? '#086359' : '#7e93a1'}
                    strokeWidth={px}
                  />
                );
              })}
          {pin && (
            <g
              data-testid="base-marker"
              pointerEvents="none"
              transform={`translate(${pin.x} ${pin.y}) scale(${px})`}
            >
              <circle r="11" fill="#fff5" stroke="white" strokeWidth="5" />
              <circle r="11" fill="none" stroke="#c65302" strokeWidth="2" />
              <path d="M-17 0H-6M6 0H17M0 -17V-6M0 6V17" stroke="#c65302" strokeWidth="2" />
            </g>
          )}
        </g>
      </svg>
      {empty && <p className="base-empty">Nejdřív zakreslete stěny v půdorysu.</p>}
      <div className="base-zoom">
        <button
          disabled={empty}
          aria-pressed={picking || !!pin}
          data-testid="base-pin"
          onClick={() => {
            if (pin) onPin(null);
            else setPicking(!picking);
          }}
        >
          <TargetRegular />
          {pin ? 'Odepnout' : picking ? 'Klikněte do plánu' : 'Připnout místo'}
        </button>
        <button aria-label="Oddálit" onClick={() => zoom(0.8)}>
          <SubtractRegular />
        </button>
        <button aria-label="Přiblížit" onClick={() => zoom(1.25)}>
          <AddRegular />
        </button>
        <button aria-label="Celý půdorys" onClick={() => setManual(null)}>
          <FullScreenMaximizeRegular />
        </button>
      </div>
    </div>
  );
}
