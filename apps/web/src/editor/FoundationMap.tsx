import type { Id, Point } from '@ed/core';
import {
  type FoundationLevel,
  type FoundationPlan,
  meshToLayer,
  outlineDiagonals,
  snapFoundationPoint,
  snapMeshPiece,
} from '@ed/geometry';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AddRegular,
  SubtractRegular,
  TargetRegular,
  FullScreenMaximizeRegular,
} from '@fluentui/react-icons';
import { type EarthCutDrawing, EarthCutShapes } from './EarthingCutMap';
import { type BlockDrawing, BlockShapes } from './FoundationBlocksMap';
import { type RebarDrawing, RebarShapes } from './FoundationRebarMap';
import { type MeshDrag, type MeshDrawing, MeshShapes } from './FoundationMeshMap';
import { type TraceDrawing, TraceShapes } from './FoundationTrace';
import { type PipeDrawing, PipeShapes } from './PipeworkMap';
import { currentRun } from './FoundationRuns';
import { fitView, toWorld, worldToLocal, zoomAt, type View } from './view';

const points = (poly: Point[]) => poly.map((p) => p.x + ',' + p.y).join(' ');
const routeColor = (type: string) =>
  type === 'earthing'
    ? '#98600a'
    : type === 'waste'
      ? '#9c4a26'
      : type === 'water'
        ? '#1672c5'
        : '#7855ad';

export interface EarthMarks {
  list: { nodeId: Id; at: Point; ready: boolean; title: string; name?: string }[];
  selected: Id | null;
  onPick: (nodeId: Id | null) => void;
  /** Konce vývodů; vybraný má kóty ke dvěma hranám. */
  leads: { id: Id; name: string; at: Point; ready: boolean; dims: { mm: number; to: Point }[] }[];
  lead: Id | null;
  onLead: (id: Id | null) => void;
}
export type MapTool =
  | { kind: 'axis'; onDone: (a: Point, b: Point) => void }
  | { kind: 'point'; onDone: (at: Point) => void }
  | { kind: 'polygon'; onDone: (points: Point[]) => void };
const FEATURE_FILL = {
  opening: 'white',
  pocket: '#e6eff4',
  thickening: '#5f93b3a0',
  raise: '#c9b6e0a0',
};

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

/** Místní plocha vrstvy, terénu nebo vlastní jáma. */
function PlaceShape({ place: x, px }: { place: FoundationPlan['places'][number]; px: number }) {
  return (
    <polygon
      points={points(x.polygon)}
      data-testid="base-place"
      fill="#d08c2c2e"
      stroke="#8a5a12"
      strokeWidth={px * 1.5}
      strokeDasharray={`${px * 8} ${px * 4}`}
      pointerEvents="none"
    >
      <title>{x.name}</title>
    </polygon>
  );
}

function Drawing({
  plan,
  level,
  px,
  selected,
  run = null,
  feature = null,
  earth = false,
}: {
  plan: FoundationPlan;
  level: FoundationLevel;
  px: number;
  selected: Id | null;
  run?: Id | null;
  feature?: Id | null;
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
      {(level.kind === 'slab' || level.kind === 'layers') &&
        plan.places
          .filter((x) => x.level === 'layers' && level.kind === 'layers')
          .map((x, i) => <PlaceShape key={i} place={x} px={px} />)}
      {(level.kind === 'slab' || level.kind === 'layers') &&
        plan.features.map((x) => (
          <polygon
            key={x.id}
            points={points(x.polygon)}
            data-feature-id={x.id}
            fill={FEATURE_FILL[x.kind]}
            stroke={feature === x.id ? '#c65302' : '#33465d'}
            strokeWidth={px * (feature === x.id ? 3 : 1.25)}
            {...(x.kind !== 'opening' && { strokeDasharray: `${px * 6} ${px * 3}` })}
          >
            <title>{x.name}</title>
          </polygon>
        ))}
      {strips &&
        plan.pieces.map((piece, i) => (
          <polygon
            key={i}
            points={points(piece.polygon)}
            data-strip-id={piece.stripId}
            data-run-id={piece.runId}
            fill={
              run === piece.runId ? '#f0a43c' : selected === piece.stripId ? '#00ab9b' : '#9db8c6'
            }
            stroke={selected === piece.stripId ? '#00675c' : '#556e82'}
            strokeWidth={px * 1.25}
          />
        ))}
      {strips &&
        plan.places
          .filter((x) => x.level === 'strips')
          .map((x, i) => <PlaceShape key={i} place={x} px={px} />)}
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
              <line
                x1={r.a.x}
                y1={r.a.y}
                x2={r.b.x}
                y2={r.b.y}
                stroke={c}
                strokeWidth={px * (r.replaced ? 1.5 : 3)}
                {...(r.replaced && { strokeDasharray: `${px * 6} ${px * 5}`, opacity: 0.6 })}
              />
              {(r.replaced ? [] : [r.a, r.b]).map((p, i) => (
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

/** Díl nebo volný konec potrubí pod ukazatelem. */
function pipeUnder(el: SVGElement) {
  const g = el.closest<SVGElement>('[data-pipe-run]')?.dataset;
  return g
    ? {
        run: g['pipeRun'] as Id,
        part: (g['pipeId'] as Id | undefined) ?? null,
        end: g['pipeEnd'] ?? null,
      }
    : null;
}

/** Osa vybraného úseku: šipka ve směru, délka a šířka. */
function RunAxis({ run: r, px }: { run: FoundationPlan['runs'][number]; px: number }) {
  const deg = (Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x) * 180) / Math.PI;
  const upright = Math.abs(deg) > 90 ? 180 : 0;
  const length = Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y) / px;
  const label = `${r.axisM.toLocaleString('cs-CZ', { maximumFractionDigits: 3 })} m × ${r.widthMm.toLocaleString('cs-CZ')} mm`;
  return (
    <g
      pointerEvents="none"
      data-testid="base-run-axis"
      transform={`translate(${r.a.x} ${r.a.y}) rotate(${deg}) scale(${px})`}
    >
      <path
        d={`M0 -5V5M0 0H${length}m-9 -5l9 5l-9 5`}
        fill="none"
        stroke="#5b2f00"
        strokeWidth="2"
      />
      <text
        transform={`translate(${length / 2} 0) rotate(${upright})`}
        y={-7}
        textAnchor="middle"
        fontSize="12"
        fontWeight="600"
        fill="#3d1f00"
        stroke="white"
        strokeWidth="3"
        paintOrder="stroke"
      >
        {label}
      </text>
    </g>
  );
}

type Side = FoundationPlan['sides'][number];
/** O kolik mm ven je bod od strany obrysu; strana vede kolem desky proti směru hodin nebo po něm. */
function sideShift(s: Side, polygon: Point[], from: Point, to: Point) {
  const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
  const n = { x: (s.b.y - s.a.y) / len, y: -(s.b.x - s.a.x) / len };
  const turn = polygon.reduce((sum, p, i) => {
    const q = polygon[(i + 1) % polygon.length]!;
    return sum + p.x * q.y - q.x * p.y;
  }, 0);
  const mm = ((to.x - from.x) * n.x + (to.y - from.y) * n.y) * Math.sign(turn || 1);
  return Math.round(mm / 10) * 10;
}
const Dim = ({ a, b, px, text }: { a: Point; b: Point; px: number; text: string }) => (
  <text
    x={(a.x + b.x) / 2}
    y={(a.y + b.y) / 2}
    textAnchor="middle"
    dominantBaseline="central"
    fontSize={px * 12}
    fontWeight="600"
    fill="#16232f"
    stroke="white"
    strokeWidth={px * 3}
    paintOrder="stroke"
    pointerEvents="none"
  >
    {text}
  </text>
);
const metres = (mm: number) =>
  `${(mm / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 3 })} m`;

/** Strany obrysu s délkou a úhlopříčkami. Stranu jde vybrat a vybranou táhnout. */
function OutlineSides({
  plan,
  px,
  selected,
  drag,
}: {
  plan: FoundationPlan;
  px: number;
  selected: number | null;
  drag: { side: number; mm: number } | null;
}) {
  return (
    <g data-testid="base-sides">
      {plan.polygons.flatMap(outlineDiagonals).map((x, i) => (
        <g key={`d${i}`} pointerEvents="none" data-testid="base-diagonal">
          <line
            x1={x.a.x}
            y1={x.a.y}
            x2={x.b.x}
            y2={x.b.y}
            stroke="#55788d"
            strokeWidth={px}
            strokeDasharray={`${px * 3} ${px * 5}`}
          />
          {/* čísla úhlopříček by se ve středu překryla */}
          <Dim
            a={x.a}
            b={{ x: x.a.x + (x.b.x - x.a.x) / 2, y: x.a.y + (x.b.y - x.a.y) / 2 }}
            px={px}
            text={metres(x.mm)}
          />
        </g>
      ))}
      {plan.sides.map((s, i) => {
        const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
        const on = selected === i;
        return (
          <g key={i}>
            {len / px > 60 && <Dim a={s.a} b={s.b} px={px} text={metres(len)} />}
            <line
              data-side={i}
              data-testid="base-side-hit"
              x1={s.a.x}
              y1={s.a.y}
              x2={s.b.x}
              y2={s.b.y}
              stroke={on ? '#c65302' : 'transparent'}
              strokeOpacity={on ? 0.25 : 1}
              strokeWidth={px * 14}
              style={{ cursor: on ? 'move' : 'pointer' }}
            />
          </g>
        );
      })}
      {drag && plan.sides[drag.side] && <SideGhost plan={plan} px={px} {...drag} />}
    </g>
  );
}
function SideGhost({
  plan,
  px,
  side,
  mm,
}: {
  plan: FoundationPlan;
  px: number;
  side: number;
  mm: number;
}) {
  const s = plan.sides[side]!;
  const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
  const n = { x: (s.b.y - s.a.y) / len, y: -(s.b.x - s.a.x) / len };
  const sign = Math.sign(
    sideShift(s, plan.polygons[s.polygon] ?? [], s.a, {
      x: s.a.x + n.x * 1000,
      y: s.a.y + n.y * 1000,
    }) || 1,
  );
  const move = (v: Point) => ({ x: v.x + n.x * mm * sign, y: v.y + n.y * mm * sign });
  const [a, b] = [move(s.a), move(s.b)];
  return (
    <g pointerEvents="none" data-testid="base-side-ghost">
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#c65302" strokeWidth={px * 3} />
      <Dim a={a} b={b} px={px} text={`${mm > 0 ? '+' : ''}${mm.toLocaleString('cs-CZ')} mm`} />
    </g>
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
  run,
  axes,
  tool,
  feature,
  side,
  onFeature,
  onSide,
  gaps,
  onStop,
  mesh,
  joints,
  cut,
  blocks,
  rebar,
  trace,
  pipes,
}: {
  plan: FoundationPlan;
  level: FoundationLevel;
  overlay: FoundationLevel | undefined;
  pin: Point | null;
  onPin: (v: Point | null) => void;
  selected: Id | null;
  onSelect: (v: Id | null, run: Id | null) => void;
  /** Vybraný úsek pasu. */
  run: Id | null;
  /** Nakreslené a zatím neuložené osy. */
  axes: { a: Point; b: Point }[];
  /** Nastavené = kreslí se osa pasu, obrys, nebo se umisťuje bod. */
  tool: MapTool | null;
  /** Vybraný tvar v desce a strana obrysu. */
  feature: Id | null;
  side: number | null;
  onFeature: (id: Id | null) => void;
  /** Výběr strany obrysu, nebo její posun ven o mm. */
  onSide: (side: number, byMm?: number) => void;
  /** Volné konce stěn a návrh spojnic, když se obrys neuzavřel. */
  gaps: { ends: Point[]; gaps: { a: Point; b: Point; mm: number }[] };
  onStop: () => void;
  /** Díly zemniče podle dělení. */
  cut: EarthCutDrawing | null;
  /** Spoje uzemnění. */
  joints: EarthMarks | null;
  /** Ztracené bednění; null = jen obrysy bez výběru. */
  blocks: BlockDrawing | null;
  /** Pruty v pasech a bednění. */
  rebar: RebarDrawing | null;
  /** Sledovaná trasa přes všechny úrovně. */
  trace: TraceDrawing | null;
  /** Potrubí ze skutečných dílů. */
  pipes: PipeDrawing | null;
  /** Pokládka sítě přes desku. */
  mesh: MeshDrawing | null;
  earth: boolean;
  draft: Id[] | null;
  toggleWall: (id: Id) => void;
  opacity: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [manual, setManual] = useState<View | null>(null);
  const [picking, setPicking] = useState(false);
  const [from, setFrom] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [outline, setOutline] = useState<Point[]>([]);
  const drawing = !!tool;
  const [moving, setMoving] = useState<{ side: number; mm: number } | { piece: MeshDrag } | null>(
    null,
  );
  const sidesOn = level.kind === 'slab' && !mesh && !drawing && !earth;
  useEffect(() => {
    if (!drawing) return;
    setPicking(false);
    const stop = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      onStop();
    };
    document.addEventListener('keydown', stop);
    return () => document.removeEventListener('keydown', stop);
  }, [drawing, onStop]);
  useEffect(() => {
    if (drawing) return;
    setFrom(null);
    setCursor(null);
    setOutline([]);
  }, [drawing]);
  const drag = useRef<{
    start: Point;
    view: View;
    id: number;
    strip: Id | null;
    run: Id | null;
    feature: Id | null;
    piece: number | null;
    side: number | null;
    joint: Id | null;
    block: Id | null;
    laid: string | null;
    rebar: Id | null;
    lead: Id | null;
    wall: Id | null;
    pipe: { run: Id; part: Id | null; end: string | null } | null;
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
      ...plan.blockWalls.flatMap((x) => x.polygons.flat()),
      ...plan.routes
        .filter((r) => r.below || r.discipline === 'earthing')
        .flatMap((r) => [r.a, r.b]),
      ...plan.pipes,
    ],
    [plan],
  );
  const fit = useMemo(() => fitView(bounds, size.width, size.height, 36), [bounds, size]);
  const view = manual ?? fit;
  const px = 1 / view.scale;
  const snap = (at: Point) => {
    const v = toWorld(view, at);
    const [first] = outline;
    // první bod obrysu ho uzavře
    if (first && outline.length >= 3 && Math.hypot(v.x - first.x, v.y - first.y) <= px * 12)
      return first;
    return snapFoundationPoint(plan, level.floorId, v, from, px * 12);
  };
  const chosen = currentRun(plan.runs, run);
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
        className={picking || drawing ? 'pick' : ''}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          const strip = (e.target as SVGElement).dataset['stripId'] as Id | undefined;
          const wall = (e.target as SVGElement).dataset['wallId'] as Id | undefined;
          drag.current = {
            wall: wall ?? null,
            pipe: pipeUnder(e.target as SVGElement),
            id: e.pointerId,
            start: position(e),
            view,
            strip: strip ?? null,
            feature: ((e.target as SVGElement).dataset['featureId'] as Id | undefined) ?? null,
            lead: ((e.target as SVGElement).dataset['leadId'] as Id | undefined) ?? null,
            block: ((e.target as SVGElement).dataset['blockId'] as Id | undefined) ?? null,
            laid: (e.target as SVGElement).dataset['laidId'] ?? null,
            rebar:
              ((e.target as SVGElement).closest<SVGElement>('[data-rebar-id]')?.dataset[
                'rebarId'
              ] as Id | undefined) ?? null,
            joint: ((e.target as SVGElement).dataset['nodeId'] as Id | undefined) ?? null,
            piece: (([v]) => (v ? Number(v) : null))([(e.target as SVGElement).dataset['piece']]),
            side: (([v]) => (v ? Number(v) : null))([(e.target as SVGElement).dataset['side']]),
            run: ((e.target as SVGElement).dataset['runId'] as Id | undefined) ?? null,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (drawing && !d) setCursor(snap(position(e)));
          if (!d || d.id !== e.pointerId) return;
          const p = position(e),
            dx = p.x - d.start.x,
            dy = p.y - d.start.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          d.moved = true;
          const [from, to] = [toWorld(view, d.start), toWorld(view, p)];
          const held = plan.sides[side ?? -1];
          if (sidesOn && held && d.side === side) {
            const mm = sideShift(held, plan.polygons[held.polygon] ?? [], from, to);
            setMoving({ side: d.side!, mm });
            return;
          }
          const piece = d.piece !== null && mesh?.onMove && d.piece === mesh.piece;
          if (piece) {
            const local = (v: Point) =>
              meshToLayer(worldToLocal(v, mesh.placement), mesh.layer.layer);
            const [a, b] = [local(from), local(to)];
            const old = mesh.pieces[d.piece!]!;
            setMoving({
              piece: {
                index: d.piece!,
                ...snapMeshPiece(
                  mesh.layer,
                  mesh.pieces,
                  d.piece!,
                  { u: old.u + b.x - a.x, v: old.v + b.y - a.y },
                  px * 10,
                ),
              },
            });
            return;
          }
          setManual({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
        }}
        onPointerCancel={() => {
          setMoving(null);
          drag.current = null;
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          drag.current = null;
          setMoving(null);
          if (d.moved) {
            if (moving && 'piece' in moving) mesh?.onMove?.(moving.piece.index, moving.piece);
            else if (moving && moving.mm) onSide(moving.side, moving.mm);
            return;
          }
          if (tool) {
            const at = snap(position(e));
            if (tool.kind === 'point') {
              tool.onDone(at);
              return;
            }
            if (tool.kind === 'polygon') {
              const [first] = outline;
              if (first && Math.hypot(at.x - first.x, at.y - first.y) <= px * 12) {
                if (outline.length >= 3) tool.onDone(outline);
                return;
              }
              if (from && Math.hypot(at.x - from.x, at.y - from.y) < 1) return;
              setOutline([...outline, at]);
            } else if (from && Math.hypot(at.x - from.x, at.y - from.y) >= 1) tool.onDone(from, at);
            setFrom(at);
          } else if (picking) {
            onPin(toWorld(view, position(e)));
            setPicking(false);
          } else if (draft !== null) {
            if (d.wall) toggleWall(d.wall);
          } else if (mesh) mesh.onPiece(d.piece);
          else if (pipes) {
            const { run, part, end } = d.pipe ?? {};
            if (run && end) {
              const [partId, n] = end.split('/');
              pipes.onEnd(run, { partId: partId as Id, end: Number(n) });
            } else if (run && part) pipes.onPart(run, part);
          } else if (joints && d.lead) joints.onLead(d.lead);
          else if (joints) joints.onPick(d.joint);
          else if (rebar) rebar.onPick(d.rebar);
          else if (blocks) blocks.onPick(d.block, d.laid);
          else if (level.kind === 'strips' && !earth) onSelect(d.strip, d.run);
          else if (sidesOn && d.side !== null) onSide(d.side);
          else if (level.kind === 'slab') onFeature(d.feature);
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
          <Drawing
            plan={plan}
            level={level}
            px={px}
            selected={selected}
            run={chosen?.id ?? null}
            feature={feature}
            earth={earth}
          />
          {level.kind === 'strips' && draft === null && !drawing && (
            <BlockShapes walls={plan.blockWalls} value={blocks} px={px} />
          )}
          {rebar && <RebarShapes value={rebar} px={px} />}
          {cut && <EarthCutShapes value={cut} px={px} />}
          {joints?.list.map((x) => (
            <rect
              key={x.nodeId}
              data-node-id={x.nodeId}
              data-testid="earth-joint-mark"
              transform={`translate(${x.at.x} ${x.at.y}) scale(${px}) rotate(45)`}
              x={-7}
              y={-7}
              width={14}
              height={14}
              fill={joints.selected === x.nodeId ? '#c65302' : x.ready ? '#00867a' : '#fff'}
              stroke={x.ready ? '#00594f' : '#c65302'}
              strokeWidth={2.5}
            >
              <title>{x.title}</title>
            </rect>
          ))}
          {joints?.list.map(
            (x) =>
              x.name && (
                <text
                  key={`name-${x.nodeId}`}
                  data-testid="earth-joint-name"
                  x={x.at.x}
                  y={x.at.y + px * 24}
                  textAnchor="middle"
                  fontSize={px * 12}
                  fontWeight="700"
                  fill="#16232f"
                  stroke="white"
                  strokeWidth={px * 3}
                  paintOrder="stroke"
                  pointerEvents="none"
                >
                  {x.name}
                </text>
              ),
          )}
          {joints?.leads.map((x) => (
            <g key={x.id}>
              {x.dims.map((v, i) => (
                <g key={i} pointerEvents="none" data-testid="earth-lead-dim">
                  <line
                    x1={x.at.x}
                    y1={x.at.y}
                    x2={v.to.x}
                    y2={v.to.y}
                    stroke="#33465d"
                    strokeWidth={px * 1.5}
                    strokeDasharray={`${px * 5} ${px * 3}`}
                  />
                  <text
                    x={(x.at.x + v.to.x) / 2}
                    y={(x.at.y + v.to.y) / 2}
                    textAnchor="middle"
                    fontSize={px * 12}
                    fill="#16232f"
                    stroke="white"
                    strokeWidth={px * 3}
                    paintOrder="stroke"
                  >
                    {Math.round(v.mm)}
                  </text>
                </g>
              ))}
              <circle
                cx={x.at.x}
                cy={x.at.y}
                r={px * 8}
                data-lead-id={x.id}
                data-testid="earth-lead-mark"
                fill={joints.lead === x.id ? '#c65302' : x.ready ? '#1672c5' : '#fff'}
                stroke={x.ready ? '#0d4c86' : '#c65302'}
                strokeWidth={px * 2.5}
              >
                <title>{x.name}</title>
              </circle>
              <text
                x={x.at.x}
                y={x.at.y - px * 13}
                textAnchor="middle"
                fontSize={px * 13}
                fontWeight="700"
                fill="#16232f"
                stroke="white"
                strokeWidth={px * 3}
                paintOrder="stroke"
                pointerEvents="none"
              >
                {x.name}
              </text>
            </g>
          ))}
          {pipes &&
            // pasy pod potrubím ukazují, kudy bude potřeba projít
            plan.pieces.map((x, i) => (
              <polygon
                key={i}
                points={points(x.polygon)}
                fill="#9db8c6"
                fillOpacity={0.35}
                stroke="#7e93a1"
                strokeWidth={px}
                pointerEvents="none"
              />
            ))}
          {pipes && <PipeShapes value={pipes} px={px} />}
          {mesh && (
            <MeshShapes
              value={mesh}
              px={px}
              drag={moving && 'piece' in moving ? moving.piece : null}
            />
          )}
          {sidesOn && (
            <OutlineSides
              plan={plan}
              px={px}
              selected={side}
              drag={moving && 'side' in moving ? moving : null}
            />
          )}
          {(level.kind === 'slab' || level.kind === 'layers') && (
            <g pointerEvents="none" data-testid="base-gaps">
              {gaps.gaps.map((x, i) => (
                <g key={i}>
                  <line
                    x1={x.a.x}
                    y1={x.a.y}
                    x2={x.b.x}
                    y2={x.b.y}
                    stroke="#c62020"
                    strokeWidth={px * 2}
                    strokeDasharray={`${px * 8} ${px * 5}`}
                  />
                  <Dim a={x.a} b={x.b} px={px} text={metres(x.mm)} />
                </g>
              ))}
              {gaps.ends.map((v, i) => (
                <circle
                  key={i}
                  data-testid="base-free-end"
                  cx={v.x}
                  cy={v.y}
                  r={px * 9}
                  fill="#fff8"
                  stroke="#c62020"
                  strokeWidth={px * 3}
                />
              ))}
            </g>
          )}
          {level.kind === 'slab' && side !== null && plan.sides[side] && (
            <line
              data-testid="base-side"
              pointerEvents="none"
              x1={plan.sides[side].a.x}
              y1={plan.sides[side].a.y}
              x2={plan.sides[side].b.x}
              y2={plan.sides[side].b.y}
              stroke="#c65302"
              strokeWidth={px * 4}
            />
          )}
          {level.kind === 'strips' && !earth && draft === null && (
            <>
              {plan.floors
                .find((f) => f.floorId === level.floorId)
                ?.walls.filter((w) => plan.runs.length > 0 && plan.uncovered.includes(w.id))
                .map((w) => (
                  <polygon
                    key={w.id}
                    points={points(w.polygon)}
                    data-testid="base-uncovered"
                    pointerEvents="none"
                    fill="#e8a33933"
                    stroke="#b76a00"
                    strokeDasharray={`${px * 6} ${px * 4}`}
                    strokeWidth={px * 1.5}
                  />
                ))}
              {chosen && <RunAxis run={chosen} px={px} />}
            </>
          )}
          {overlay && (
            <g opacity={opacity} pointerEvents="none" data-testid="base-overlay">
              <Drawing plan={plan} level={overlay} px={px} selected={null} />
            </g>
          )}
          {trace && <TraceShapes value={trace} level={level} px={px} />}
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
          {(drawing || axes.length > 0) && (
            <g pointerEvents="none" stroke="#c65302" strokeWidth={px * 2.5} data-testid="base-axes">
              {drawing &&
                plan.floors
                  .find((f) => f.floorId === level.floorId)
                  ?.walls.map((w) => (
                    <line
                      key={w.id}
                      x1={w.a.x}
                      y1={w.a.y}
                      x2={w.b.x}
                      y2={w.b.y}
                      stroke="#7e93a1"
                      strokeWidth={px}
                    />
                  ))}
              {[
                ...axes,
                ...outline.slice(1).map((b, i) => ({ a: outline[i]!, b })),
                ...(from && cursor ? [{ a: from, b: cursor }] : []),
              ].map((x, i) => (
                <line key={i} x1={x.a.x} y1={x.a.y} x2={x.b.x} y2={x.b.y} />
              ))}
              {(cursor ?? from) && (
                <circle cx={(cursor ?? from)!.x} cy={(cursor ?? from)!.y} r={px * 5} fill="white" />
              )}
              {from && cursor && Math.hypot(cursor.x - from.x, cursor.y - from.y) >= 1 && (
                <text
                  x={(from.x + cursor.x) / 2}
                  y={(from.y + cursor.y) / 2 - px * 8}
                  textAnchor="middle"
                  fontSize={px * 13}
                  fill="#3d1f00"
                  stroke="white"
                  strokeWidth={px * 3}
                  paintOrder="stroke"
                >
                  {Math.round(Math.hypot(cursor.x - from.x, cursor.y - from.y)).toLocaleString(
                    'cs-CZ',
                  )}{' '}
                  mm
                </text>
              )}
            </g>
          )}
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
