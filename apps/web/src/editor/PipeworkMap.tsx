import type { FloorPlacement, Id, Point, PipeUse } from '@ed/core';
import {
  type PipeAssembly,
  type PipeClash,
  type PlacedPipe,
  type V3,
  pipeBodies,
  pipeCentre,
  pipeProfiles,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { localToWorld } from './view';

const fmt = (n: number, digits = 0) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
export const PIPE_COLORS: Record<PipeUse, string> = { sewage: '#9c4a26', radon: '#5b6b1f' };
const GHOST = '#1672c5';
const CHOSEN = '#c65302';
/** Stav pole; text s názvem je vždy vedle, barva sama nic neznamená. */
const FIELD_COLORS: Record<string, string> = {
  ...{ connected: '#00867a', linked: '#00867a', exempt: '#7b7b7b' },
  ...{ blocked: '#b3261e', empty: '#b3261e', lost: '#b3261e' },
};
const HALO = {
  stroke: 'white',
  paintOrder: 'stroke',
  textAnchor: 'middle',
  pointerEvents: 'none',
} as const;

export interface PipeDrawing {
  /** Sestavy otevřeného účelu; ostatní jsou jen slabě. */
  list: { a: PipeAssembly; placement: FloorPlacement; faint: boolean }[];
  runId: Id | null;
  partId: Id | null;
  /** Aktivní „+“. */
  on: { partId: Id; end: number } | null;
  /** Díly z náhledu, ještě neuložené. */
  ghost: PlacedPipe[];
  clashes: PipeClash[];
  /** Místo, ke kterému se přeskočilo z nálezu. */
  spot: Point | null;
  /** Pole propustné vrstvy a trasa z vybraného dílu ven; jen u odvětrání podloží. */
  fields: {
    key: string;
    name: string;
    state: string;
    polygons: Point[][];
    at: Point;
    on: boolean;
  }[];
  trail: ReadonlySet<Id>;
  onPart: (runId: Id, partId: Id) => void;
  onEnd: (runId: Id, on: { partId: Id; end: number }) => void;
}

/** Půdorys dílů ve skutečné šířce, s hrdly, volnými konci a středy střetů. */
export function PipeShapes({ value: v, px }: { value: PipeDrawing; px: number }) {
  const { t } = useTranslation();
  const chosen = v.list.find((x) => x.a.run.id === v.runId);
  const body = (x: PlacedPipe, place: FloorPlacement, color: string, ghost = false) =>
    pipeBodies(x).map((b, i) => {
      const [a, c] = [b.a, b.b].map((k) => localToWorld({ x: k[0], y: k[1] }, place)) as [
        Point,
        Point,
      ];
      return (
        <line
          key={i}
          x1={a.x}
          y1={a.y}
          x2={c.x}
          y2={c.y}
          stroke={color}
          strokeWidth={Math.max(px * 4, (b.r ?? 0) * 2)}
          strokeOpacity={ghost ? 0.55 : 1}
        />
      );
    });
  return (
    <g data-testid="pipe-map">
      {v.fields.map((f) => (
        <g key={f.key} data-testid="radon-region" data-state={f.state} pointerEvents="none">
          {f.polygons.map((k, i) => (
            <polygon
              key={i}
              points={k.map((q) => `${q.x},${q.y}`).join(' ')}
              fill={FIELD_COLORS[f.state] ?? '#7b7b7b'}
              fillOpacity={f.on ? 0.4 : 0.18}
              stroke={FIELD_COLORS[f.state] ?? '#7b7b7b'}
              strokeOpacity={0.5}
              strokeWidth={px}
              strokeDasharray={f.state === 'region' ? `${px * 6} ${px * 4}` : undefined}
            />
          ))}
          <text x={f.at.x} y={f.at.y + px * 18} fontSize={px * 13} strokeWidth={px * 3} {...HALO}>
            {f.name}
          </text>
        </g>
      ))}
      {v.list.map(({ a, placement, faint }) =>
        a.parts.map((x) => {
          const mine = a.run.id === v.runId;
          const c = localToWorld(point(pipeCentre(x)), placement);
          const joint = localToWorld(point(x.ends[x.part.own]!.at), placement);
          return (
            <g
              key={x.part.id}
              data-pipe-id={x.part.id}
              data-pipe-run={a.run.id}
              data-testid="pipe-shape"
              opacity={faint ? 0.3 : mine || !chosen ? 1 : 0.55}
            >
              <title>{`${x.mark} · ${x.product.name}`}</title>
              {v.trail.has(x.part.id) &&
                pipeBodies(x).map((b, i) => {
                  const [q, w] = [
                    localToWorld(point(b.a), placement),
                    localToWorld(point(b.b), placement),
                  ];
                  return (
                    <line
                      key={`t${i}`}
                      data-testid="radon-trail"
                      {...{ x1: q.x, y1: q.y, x2: w.x, y2: w.y }}
                      stroke="#ffb300"
                      strokeOpacity={0.6}
                      strokeWidth={(b.r ?? 0) * 2 + px * 12}
                      strokeLinecap="round"
                    />
                  );
                })}
              {body(x, placement, x.part.id === v.partId ? CHOSEN : PIPE_COLORS[a.run.use])}
              <circle cx={joint.x} cy={joint.y} r={px * 2.5} fill="white" pointerEvents="none" />
              {mine && Math.hypot(...span(x)) / px > 26 && (
                <text x={c.x} y={c.y - px * 6} fontSize={px * 11} strokeWidth={px * 3} {...HALO}>
                  {x.mark}
                </text>
              )}
            </g>
          );
        }),
      )}
      {chosen?.a.ends.map(({ partId, end }) => {
        const e = chosen.a.parts.find((x) => x.part.id === partId)!.ends[end]!;
        const at = localToWorld(point(e.at), chosen.placement);
        const active = v.on?.partId === partId && v.on.end === end;
        const label = t(
          e.mark
            ? `pipework.stateOf.${chosen.a.run.use}.${e.mark.state}`
            : 'pipework.build.openEnd',
        );
        return (
          <g
            key={`${partId}/${end}`}
            data-pipe-end={`${partId}/${end}`}
            data-pipe-run={chosen.a.run.id}
            data-testid="pipe-end"
            transform={`translate(${at.x} ${at.y}) scale(${px})`}
          >
            <title>{label}</title>
            <circle
              r={active ? 11 : 8}
              fill={active ? CHOSEN : e.mark ? '#00867a' : 'white'}
              stroke={active ? 'white' : e.mark ? 'white' : CHOSEN}
              strokeWidth={2}
            />
            <path
              d={e.mark && !active ? 'M-3.5 0L-1 3L4 -3' : 'M-4 0H4M0 -4V4'}
              fill="none"
              stroke={active || e.mark ? 'white' : CHOSEN}
              strokeWidth={2}
            />
          </g>
        );
      })}
      {chosen &&
        v.ghost.map((x) => (
          <g key={x.part.id} pointerEvents="none" data-testid="pipe-ghost">
            {body(x, chosen.placement, GHOST, true)}
          </g>
        ))}
      {v.clashes.map((x, i) => {
        const place = v.list.find((k) => k.a.run.id === x.runId)?.placement;
        if (!place) return null;
        const at = localToWorld(point(x.at), place);
        return (
          <path
            key={i}
            data-testid="pipe-clash-mark"
            pointerEvents="none"
            transform={`translate(${at.x} ${at.y}) scale(${px})`}
            d="M0 -9L9 7H-9Z"
            fill={x.passage ? '#00867a' : '#b3261e'}
            stroke="white"
            strokeWidth={1.5}
          />
        );
      })}
      {v.spot && (
        <circle
          cx={v.spot.x}
          cy={v.spot.y}
          r={px * 20}
          fill="none"
          stroke="#b3261e"
          strokeWidth={px * 3}
          pointerEvents="none"
          data-testid="pipe-spot"
        />
      )}
    </g>
  );
}
const point = (v: V3): Point => ({ x: v[0], y: v[1] });
const span = (x: PlacedPipe) => {
  const a = x.ends[0]!.at;
  const b = x.ends.at(-1)!.at;
  return [b[0] - a[0], b[1] - a[1]];
};

/** Rozvinutý podélný profil po dně; výšky jsou zvětšené, aby byl spád vidět. */
export function PipeProfile({
  a,
  ghost,
  partId,
  onPart,
}: {
  a: PipeAssembly;
  /** Sestava i s díly z náhledu. */
  ghost: PipeAssembly | null;
  partId: Id | null;
  onPart: (id: Id) => void;
}) {
  const { t } = useTranslation();
  const known = new Set(a.parts.map((x) => x.part.id));
  const lines = pipeProfiles(ghost ?? a);
  const width = 320;
  return (
    <div data-testid="pipe-profile-view">
      {lines.map((line, i) => {
        const zs = line.pieces.flatMap((x) => [
          x.z0,
          x.z1,
          x.z0 + (x.bore0 ?? 0),
          x.z1 + (x.bore1 ?? 0),
        ]);
        const [low, high] = [Math.min(...zs), Math.max(...zs)];
        const long = Math.max(1, ...line.pieces.map((x) => x.s1));
        const kx = (width - 20) / long;
        const height = Math.max(40, Math.min(90, (high - low) * kx * 10));
        const kz = height / Math.max(1, high - low);
        const at = (s: number, z: number) => `${10 + s * kx},${16 + (high - z) * kz}`;
        const title = line.from
          ? t('pipework.profileOf', { mark: line.from.mark })
          : t('pipework.profileMain');
        const last = line.pieces.at(-1)!;
        return (
          <figure key={i} className="pipe-profile">
            <figcaption>{title}</figcaption>
            <svg
              viewBox={`0 0 ${width} ${height + 32}`}
              role="img"
              aria-label={`${title}: ${line.pieces.map((x) => x.mark).join(', ')}`}
            >
              {line.pieces.map((x) => (
                <polygon
                  key={x.partId}
                  points={[
                    at(x.s0, x.z0),
                    at(x.s1, x.z1),
                    at(x.s1, x.z1 + (x.bore1 ?? 0)),
                    at(x.s0, x.z0 + (x.bore0 ?? 0)),
                  ].join(' ')}
                  fill={
                    x.partId === partId
                      ? CHOSEN
                      : known.has(x.partId)
                        ? PIPE_COLORS[a.run.use]
                        : GHOST
                  }
                  fillOpacity={0.35}
                  stroke={known.has(x.partId) ? PIPE_COLORS[a.run.use] : GHOST}
                  onClick={() => known.has(x.partId) && onPart(x.partId)}
                >
                  <title>{x.mark}</title>
                </polygon>
              ))}
              <text x={10} y={height + 29} fontSize={11}>
                {fmt(line.pieces[0]!.z0)}
              </text>
              <text x={width - 10} y={height + 29} fontSize={11} textAnchor="end">
                {t('pipework.profileEnd', { z: fmt(last.z1), m: fmt(last.s1 / 1000, 2) })}
              </text>
            </svg>
          </figure>
        );
      })}
    </div>
  );
}
