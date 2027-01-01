import type { Id, Project, Point } from '@ed/core';
import {
  type BuildingModel,
  type OpeningView,
  type Solid,
  type SolidKind,
  type SpaceIssue,
  buildingSection,
  roofSection,
  sceneRoof,
  scenePoint,
  distance,
  updateWall,
} from '@ed/geometry';
import type { RoutedCable, SpaceItem } from '@ed/electrical';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';

export const SOLID_COLORS: Record<SolidKind, string> = {
  wall: '#b4c6d4',
  layer: '#f0dd9a',
  lintel: '#8b93c9',
  ring: '#7fb9ae',
  floorLayer: '#e5d7c1',
  ceilingLayer: '#dfe6ee',
  slab: '#a9adb3',
  footing: '#9a8f86',
  formBlock: '#c9a27e',
  baseSlab: '#8f959c',
  baseLayer: '#cdbb93',
  stair: '#b9a58c',
};
/** Jak daleko od roviny řezu se spoj uzemnění ještě ukáže. */
const NEAR_MM = 250;
export const ROOF_COLOR = '#c98a6b';
const metres = (mm: number) =>
  (mm < 0 ? '−' : mm > 0 ? '+' : '±') +
  Math.abs(mm / 1000).toLocaleString('cs-CZ', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });

/** Poloha kabelů v rovině řezu. */
function crossings(
  p: Project,
  cables: readonly RoutedCable[],
  axis: 'x' | 'y',
  at: number,
  frame?: Id,
) {
  const other = axis === 'x' ? 'y' : 'x';
  return cables.flatMap((c) =>
    c.status === 'noRoute'
      ? []
      : c.points.slice(1).flatMap((b, i) => {
          const a = c.points[i]!;
          const u = scenePoint(p, a.floorId, a, frame),
            v = scenePoint(p, b.floorId, b, frame);
          const [d0, d1] = [u[other] - at, v[other] - at];
          const floor = p.floors[a.floorId];
          if (!floor || a.floorId !== b.floorId || d0 === d1 || d0 * d1 > 0) return [];
          const t = d0 / (d0 - d1);
          return [
            {
              s: u[axis] + (v[axis] - u[axis]) * t,
              z: floor.elevationMm + a.zMm + (b.zMm - a.zMm) * t,
            },
          ];
        }),
  );
}

/** Svislý řez celou stavbou. Bere stejná tělesa jako 3D, takže výšky a vrstvy souhlasí. */
export function BuildingSection(props: {
  project: Project;
  model: BuildingModel;
  cables: readonly RoutedCable[];
  items: readonly SpaceItem[];
  /** Místo, kterým řez vede po otevření. */
  opening?: OpeningView | null;
  frame?: Id;
  focus: SpaceItem | null;
  /** Řez konstrukcí skrz připnutý bod, v osách projektu. */
  pin?: {
    at: Point;
    axis: 'x' | 'y';
    setAxis: (axis: 'x' | 'y') => void;
    onPick: (solid: Solid) => void;
    /** Spoje uzemnění v projektových souřadnicích; kreslí se jen ty u roviny řezu. */
    joints: { nodeId: Id; at: Point; zMm: number; name: string; ready: boolean }[];
    onJoint: (nodeId: Id) => void;
  };
}) {
  const { t } = useTranslation();
  const { project: p, model, focus, frame } = props;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) root.current?.scrollIntoView({ block: 'nearest' });
  }, [focus]);
  const [picked, pick] = useState<Solid | null>(null);
  const { pin } = props;
  // Střecha i elektroinstalace v původním 3D pohledu pracují v souřadnicích podlaží.
  const { faces, roofs } = pin ? { faces: [], roofs: [] } : sceneRoof(p, frame);
  const box = useMemo(() => {
    const points = [...model.solids, ...faces].flatMap((s) => s.polygon);
    const range = (k: 'x' | 'y') => {
      const v = points.map((q) => q[k]);
      return [Math.min(...v), Math.max(...v)] as const;
    };
    return {
      x: range('x'),
      y: range('y'),
      z: [
        Math.min(...model.solids.map((s) => s.z0)),
        Math.max(...model.solids.map((s) => s.z1), ...roofs.map((r) => r.topMm)),
      ] as const,
    };
  }, [model, faces, roofs]);
  // řez kolmo ke stěně ukáže prostup v celé tloušťce
  const opening = focus ? null : props.opening;
  const [freeAxis, setAxis] = useState<'x' | 'y'>(() => {
    if (opening) return Math.abs(opening.normal.x) > Math.abs(opening.normal.y) ? 'x' : 'y';
    const w = focus?.wallId ? p.walls[focus.wallId] : undefined;
    const [a, b] = [p.wallNodes[w?.startNode as never], p.wallNodes[w?.endNode as never]];
    if (!a || !b || !w) return 'x';
    const u = scenePoint(p, w.floorId, a, frame),
      v = scenePoint(p, w.floorId, b, frame);
    return Math.abs(v.x - u.x) > Math.abs(v.y - u.y) ? 'y' : 'x';
  });
  const axis = pin?.axis ?? freeAxis;
  const [share, setShare] = useState(() => {
    if (!focus && !opening) return 50;
    const o = axis === 'x' ? 'y' : 'x';
    return (
      (((focus ? scenePoint(p, focus.floorId, focus, frame) : opening!.center)[o] - box[o][0]) *
        100) /
      (box[o][1] - box[o][0] || 1)
    );
  });
  const other = axis === 'x' ? 'y' : 'x';
  const at = pin?.at[other] ?? box[other][0] + ((box[other][1] - box[other][0]) * share) / 100;
  const from = box[axis][0] - 500;
  const to = box[axis][1] + 500;
  const point = (s: number) => (axis === 'x' ? { x: s, y: at } : { x: at, y: s });
  const rects = useMemo(
    () => buildingSection(model, point(from), point(to)),
    [model, axis, at, from, to],
  );
  const slopes = useMemo(
    () => roofSection(faces, point(from), point(to)),
    [faces, axis, at, from, to],
  );
  const dots = crossings(p, props.cables, axis, at, frame);
  const marks = props.items.flatMap((x) => {
    const f = p.floors[x.floorId];
    if (!f || Math.abs(scenePoint(p, x.floorId, x, frame)[other] - at) > 150) return [];
    const z =
      f.elevationMm + (x.zMm ?? f.clearHeightMm + (f.conduitLayers?.ceiling.thicknessMm ?? 0));
    return [{ x, s: scenePoint(p, x.floorId, x, frame)[axis], z }];
  });
  const joints = (pin?.joints ?? []).filter((x) => Math.abs(x.at[other] - at) <= NEAR_MM);
  const [z0, z1] = [
    Math.min(box.z[0], ...joints.map((x) => x.zMm)) - 300,
    Math.max(box.z[1], ...joints.map((x) => x.zMm)) + 300,
  ];
  const width = distance(point(from), point(to));
  const label = (s: Solid) =>
    [
      t(`space.kind.${s.kind}`),
      s.name,
      `${Math.round(s.z1 - s.z0)} mm`,
      `${metres(s.z0)} až ${metres(s.z1)} m`,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <div data-testid="building-section" ref={root}>
      <div className="model-tools">
        <select
          aria-label={t('space.direction')}
          data-testid="section-axis"
          value={axis}
          onChange={(e) => {
            pick(null);
            (pin?.setAxis ?? setAxis)(e.target.value as 'x' | 'y');
          }}
        >
          <option value="x">{t('space.alongX')}</option>
          <option value="y">{t('space.alongY')}</option>
        </select>
        {pin ? (
          <span>
            {other.toUpperCase()} = {at.toLocaleString('cs-CZ', { maximumFractionDigits: 0 })} mm
          </span>
        ) : (
          <label>
            {t('space.position')}{' '}
            <input
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={share}
              data-testid="section-position"
              onChange={(e) => setShare(Number(e.target.value))}
            />{' '}
            {((at - box[other][0]) / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} m
          </label>
        )}
      </div>
      <div className="section-view">
        <svg
          viewBox={`0 0 ${width + 1400} ${z1 - z0}`}
          role="img"
          aria-label={t('space.section')}
          onClick={() => pick(null)}
        >
          {rects.map(({ solid, from: a, to: b }) => (
            <rect
              key={solid.id + a}
              x={a}
              y={z1 - solid.z1}
              width={b - a}
              height={solid.z1 - solid.z0}
              fill={SOLID_COLORS[solid.kind]}
              stroke={picked === solid ? '#b1006c' : '#4b5f73'}
              strokeWidth={picked === solid ? 24 : 6}
              data-testid={`section-${solid.kind}`}
              onClick={(e) => {
                e.stopPropagation();
                pick(solid);
                pin?.onPick(solid);
              }}
            >
              <title>{label(solid)}</title>
            </rect>
          ))}
          {slopes.map((x) => {
            const top = z1 - x.face.thickMm;
            return (
              <polygon
                key={x.face.id + x.from}
                points={[
                  [x.from, z1 - x.z0],
                  [x.to, z1 - x.z1],
                  [x.to, top - x.z1],
                  [x.from, top - x.z0],
                ].join(' ')}
                fill={ROOF_COLOR}
                stroke="#4b5f73"
                strokeWidth={6}
                data-testid="section-roof"
              >
                <title>{x.face.name}</title>
              </polygon>
            );
          })}
          {dots.map((d, i) => (
            <circle key={i} cx={d.s - from} cy={z1 - d.z} r={35} fill="#df490b" />
          ))}
          {marks.map(({ x, s, z }) => (
            <circle
              key={x.key}
              cx={s - from}
              cy={z1 - z}
              r={Math.max(80, x.needMm.width / 2, x.needMm.height / 2)}
              fill="none"
              stroke={
                x.state === 'approved' ? '#197a3e' : x.state === 'planned' ? '#b86a00' : '#c01818'
              }
              strokeWidth={x === focus ? 40 : 20}
              data-testid="section-mark"
            >
              <title>{`${t(`space.item.${x.kind}`)} · ${t(`space.state.${x.state}`)}`}</title>
            </circle>
          ))}
          {joints.map((x) => {
            const [cx, cy, r] = [x.at[axis] - from, z1 - x.zMm, 110];
            return (
              <g
                key={x.nodeId}
                className="section-joint"
                role="button"
                tabIndex={0}
                aria-label={x.name}
                data-testid="section-joint"
                onClick={(e) => {
                  e.stopPropagation();
                  pin!.onJoint(x.nodeId);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  pin!.onJoint(x.nodeId);
                }}
              >
                <circle cx={cx} cy={cy} r={r * 2.2} fill="transparent" />
                <path
                  d={`M${cx - r} ${cy}L${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}Z`}
                  fill={x.ready ? '#c65302' : '#fff'}
                  stroke="#c65302"
                  strokeWidth={24}
                />
                <text
                  x={cx + r * 1.4}
                  y={cy + 55}
                  fontSize={170}
                  fill="#1f0d00"
                  fontWeight={700}
                  style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 40 }}
                >
                  {x.name}
                </text>
              </g>
            );
          })}
          {pin && (
            <line
              x1={pin.at[axis] - from}
              x2={pin.at[axis] - from}
              y1={0}
              y2={z1 - z0}
              stroke="#c65302"
              vectorEffect="non-scaling-stroke"
              strokeWidth="1.5"
              strokeDasharray="5 3"
              pointerEvents="none"
            />
          )}
          {p.floorOrder.map((id) => {
            const f = p.floors[id]!;
            return (
              <g key={id} fontSize={170} fill="#0061b0">
                <line
                  x1={0}
                  x2={width + 1350}
                  y1={z1 - f.elevationMm}
                  y2={z1 - f.elevationMm}
                  stroke="#0061b0"
                  strokeWidth={5}
                  strokeDasharray="60 40"
                />
                <text x={width + 40} y={z1 - f.elevationMm - 30}>
                  {f.name} {metres(f.elevationMm)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <p data-testid="section-picked">
        {picked && model.solids.includes(picked) ? label(picked) : t('space.pick')}
      </p>
    </div>
  );
}

/** Rozdíly výšek mezi stěnami, stropy a podlažími. */
export function SpaceIssues({ project: p, model }: { project: Project; model: BuildingModel }) {
  const { t } = useTranslation();
  const batch = useProjectStore((s) => s.batch);
  // stejný rozdíl u více stěn podlaží je jeden řádek
  const groups = new Map<string, SpaceIssue[]>();
  for (const x of model.issues) {
    const key = [x.code, x.floorId, x.code === 'floorOverlap' ? x.sourceId : Math.round(x.mm)];
    groups.set(key.join('/'), [...(groups.get(key.join('/')) ?? []), x]);
  }
  if (!groups.size) return null;
  return (
    <ul className="hint" data-testid="space-issues">
      {[...groups].map(([key, list]) => {
        const x = list[0]!;
        const free = list.filter((i) => p.walls[i.sourceId] && !p.walls[i.sourceId]!.locked);
        return (
          <li key={key}>
            {t(`space.issue.${x.code}`, {
              n: list.length,
              floor: p.floors[x.floorId]?.name,
              above: p.floors[x.sourceId]?.name,
              mm: Math.round(x.mm),
            })}{' '}
            {x.code === 'wallShort' && free.length > 0 && (
              <button
                data-testid="space-level-walls"
                onClick={() =>
                  batch(
                    free.map((i) =>
                      updateWall({
                        id: i.sourceId,
                        heightMm: p.walls[i.sourceId]!.heightMm + i.mm,
                      }),
                    ),
                    t('space.levelWalls'),
                  )
                }
              >
                {t('space.levelWalls')}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
