import type { FloorPlacement, Id, Point } from '@ed/core';
import type { FoundationPlan, LaidBlock } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { localToWorld } from './view';
import { useFoundationMarks } from './foundationMarks';

/** Stav panelu bednění, který potřebuje i nákres. */
export interface BlockView {
  /** Vybrané úseky bednění. */
  ids: Id[];
  /** Spodek zobrazené řady; null = jen obrysy úseků. */
  z: number | null;
  /** Podkreslit předchozí řadu. */
  below: boolean;
  piece: string | null;
  /** Díly započítané do vybraného čísla; ostatní zesvětlají. */
  only: string[] | null;
  mark: Point | null;
}
export const NO_BLOCK_VIEW: BlockView = {
  ids: [],
  z: null,
  below: true,
  piece: null,
  only: null,
  mark: null,
};
export interface BlockDrawing {
  view: BlockView;
  /** Úseky s nálezem. */
  faulty: ReadonlySet<Id>;
  /** Kusy zobrazené a předchozí řady. */
  row: LaidBlock[];
  below: LaidBlock[];
  /** Začátky běhů se směrem kladení. */
  starts: { a: Point; b: Point; widthMm: number }[];
  placement: FloorPlacement;
  onPick: (id: Id | null, piece: string | null) => void;
}
const points = (poly: readonly Point[]) => poly.map((v) => `${v.x},${v.y}`).join(' ');
export const pieceFill = (x: LaidBlock) =>
  x.cut ? '#f3b562' : x.kind === 'normal' ? '#ecd6c0' : '#a9d0bd';

/** Délka dořezu nebo označení zvláštního kusu. */
export function usePieceLabel() {
  const { t } = useTranslation();
  return (x: LaidBlock) =>
    x.cut
      ? Math.round(x.lengthMm).toLocaleString('cs-CZ')
      : x.kind === 'normal'
        ? ''
        : x.code || t(`foundation.blocks.short.${x.kind}`);
}

/** Bednění nad pasy; mimo svůj panel jen obrysem. */
export function BlockShapes({
  walls,
  value,
  px,
}: {
  walls: FoundationPlan['blockWalls'];
  value: BlockDrawing | null;
  px: number;
}) {
  const label = usePieceLabel();
  const marks = useFoundationMarks();
  const laid = value && value.view.z !== null ? value : null;
  const only = value?.view.only && new Set(value.view.only);
  const world = (v: Point) => localToWorld(v, value!.placement);
  return (
    <g data-testid="block-walls" {...(!value && { pointerEvents: 'none' })}>
      {walls.flatMap((w, i) =>
        w.polygons.map((poly, k) => {
          const on = value?.view.ids.includes(w.id);
          const bad = value?.faulty.has(w.id);
          return (
            <polygon
              key={`${i}:${k}`}
              points={points(poly)}
              data-block-id={w.id}
              data-testid="block-wall"
              fill={on && !laid ? '#f0a43c' : '#e3c3a5'}
              fillOpacity={laid ? 0.12 : value ? 0.9 : 0}
              stroke={bad ? '#c62020' : '#7a4a21'}
              strokeWidth={px * (value ? (bad && !laid ? 2.5 : 1.5) : 1)}
              {...(!value && { strokeDasharray: `${px * 5} ${px * 3}` })}
            >
              <title>
                {marks.wall(w.id)} · {w.name} · {w.rows}×
              </title>
            </polygon>
          );
        }),
      )}
      {laid?.row.map((x) => {
        const poly = x.polygon.map(world);
        const [a, b, c] = [poly[0]!, poly[1]!, poly[2]!];
        const on = laid.view.piece === x.id;
        const text = label(x);
        const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        const across = Math.abs((((deg % 180) + 180) % 180) - 90) < 45;
        return (
          <g key={x.id} {...(only && !only.has(x.id) && { opacity: 0.25 })}>
            <polygon
              points={points(poly)}
              data-block-id={x.wallId}
              data-laid-id={x.id}
              data-testid="laid-block"
              fill={on ? '#f0793c' : pieceFill(x)}
              stroke={x.fixed ? '#1672c5' : x.detail ? '#c62020' : '#7a4a21'}
              strokeWidth={px * (on || x.fixed || x.detail ? 2.5 : 1)}
            />
            {text && x.lengthMm / px > text.length * 8 && (
              <text
                transform={`translate(${(a.x + c.x) / 2} ${(a.y + c.y) / 2}) rotate(${across ? 90 : 0}) scale(${px})`}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="11"
                fontWeight="600"
                fill="#3d1f00"
                pointerEvents="none"
              >
                {text}
              </text>
            )}
          </g>
        );
      })}
      {laid?.view.below &&
        laid.below.map((x) => (
          <polygon
            key={x.id}
            points={points(x.polygon.map(world))}
            fill="none"
            stroke="#1672c5"
            strokeOpacity={0.65}
            strokeWidth={px}
            strokeDasharray={`${px * 4} ${px * 3}`}
            pointerEvents="none"
          />
        ))}
      {laid?.starts.map(({ a, b, widthMm }, i) => {
        const [p, q] = [world(a), world(b)];
        const deg = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
        return (
          <path
            key={i}
            data-testid="block-start"
            d="M0 0m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0M5 0H30m-7-5l7 5l-7 5"
            transform={`translate(${p.x} ${p.y}) rotate(${deg}) translate(0 ${widthMm / 2 + px * 10}) scale(${px})`}
            fill="none"
            stroke="#00675c"
            strokeWidth="2.5"
            pointerEvents="none"
          />
        );
      })}
      {value?.view.mark && (
        <circle
          {...(({ x, y }) => ({ cx: x, cy: y }))(world(value.view.mark))}
          r={px * 14}
          fill="none"
          stroke="#c62020"
          strokeWidth={px * 3}
          pointerEvents="none"
          data-testid="block-mark"
        />
      )}
    </g>
  );
}
