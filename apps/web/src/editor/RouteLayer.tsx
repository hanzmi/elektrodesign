import type { PipeMedium, RouteDiscipline, Id, Point, Project, RouteLaying } from '@ed/core';
import { floorWalls, normalize } from '@ed/geometry';
import { wallZoneBands } from '@ed/electrical';
import type { RulesProfile } from '@ed/rules';
import type Konva from 'konva';
import { memo } from 'react';
import { Circle, Group, Label, Line, RegularPolygon, Tag, Text } from 'react-konva';
import type { Selection } from '../store';
import { BendHandles } from './BendHandles';
import { MEDIUM_COLOR } from './UnitLayer';
import { RouteLines, RouteNodes, type StyledRouteLine } from './RouteShapes';

const mediumColor = (m: PipeMedium | undefined) => m && MEDIUM_COLOR[m];
const PIPE_COLOR: Partial<Record<RouteDiscipline, string>> = {
  water: '#0b78d0',
  waste: '#7a4b1f',
  heating: '#c4320a',
  ventilation: '#4a6b7c',
  gas: '#a88400',
  earthing: '#4d7c0f',
};
/** Barvy uložení tras (M4): drážka, trubky, lišta, žlab, SDK, stoupačka. */
export const LAYING_COLOR: Record<RouteLaying, string> = {
  wallChase: '#667085',
  floorConduit: '#b54708',
  ceilingConduit: '#1570ef',
  trunking: '#6941c6',
  tray: '#099250',
  drywall: '#c11574',
  riser: '#d92d20',
};
const SELECTED = '#175cd3';
const ZONE = 'rgba(18,183,106,0.22)';

/**
 * Kabelové trasy podlaží (M4 C1–C3): hrany barvou podle uložení s počtem kabelů, uzly (táhnutelné
 * nástrojem Výběr), stoupačky se šipkou a instalační zóny jako pásy podél stěn. Překreslí se, jen
 * když se změní vstupy, proto mají být stálé (obsluha přes useStable, `px` podle měřítka).
 */
export const RouteLayer = memo(function RouteLayer(props: {
  project: Project;
  floorId: Id;
  px: (n: number) => number;
  selection: Selection;
  /** Co jde kliknutím vybrat: úseky (a štítky tras), uzly, stoupačky. */
  pickEdges: boolean;
  pickNodes: boolean;
  pickRisers: boolean;
  /** Klik na věc trasy; vrátí false, když se klik má pustit dál (Ctrl+klik v nástroji kreslí). */
  onPick: (ev: Konva.KonvaEventObject<MouseEvent>, s: NonNullable<Selection>) => boolean;
  occupancy: Map<Id, number>;
  /** Štítky tras (T1…); panel Kabelové trasy místo nich píše délky. */
  showLabels: boolean;
  showZones: boolean;
  profile: RulesProfile;
  onNodeDrag: () => Point | null;
  onNodeDragEnd: (id: Id, pos: Point) => void;
}) {
  const { project: p, floorId, px } = props;
  const nodes = Object.values(p.routeNodes).filter((n) => n.floorId === floorId);
  const edges = Object.values(p.routeEdges).filter((e) => {
    const a = p.routeNodes[e.a];
    const b = p.routeNodes[e.b];
    return a && b && (a.floorId === floorId || b.floorId === floorId);
  });
  const w = Math.max(px(3), 25);
  const colorOf = (e: (typeof edges)[number]) =>
    mediumColor(p.routes[e.routeId]?.medium) ??
    PIPE_COLOR[p.routes[e.routeId]?.discipline ?? 'all'] ??
    LAYING_COLOR[e.laying];
  const zones: React.ReactNode[] = [];
  if (props.showZones)
    for (const wall of floorWalls(p, floorId)) {
      const bands = wallZoneBands(p, wall.id, props.profile, p.rulesOverrides);
      if (!bands) continue;
      const u = normalize({ x: wall.b.x - wall.a.x, y: wall.b.y - wall.a.y });
      for (const [i, v] of bands.vertical.entries())
        zones.push(
          <Line
            key={`${wall.id}-${i}`}
            points={[
              wall.a.x + u.x * v.sFrom,
              wall.a.y + u.y * v.sFrom,
              wall.a.x + u.x * v.sTo,
              wall.a.y + u.y * v.sTo,
            ]}
            stroke={ZONE}
            strokeWidth={wall.thicknessMm + 120}
            listening={false}
            data-testid="zone-band"
          />,
        );
    }
  const sel = props.selection;
  const selRoute = sel?.kind === 'routeEdge' ? p.routeEdges[sel.id]?.routeId : undefined;
  // štítek trasy (T1…) uprostřed její nejdelší hrany na tomto podlaží
  const longest = new Map<Id, { e: (typeof edges)[number]; len: number }>();
  for (const e of edges) {
    if (e.laying === 'riser') continue;
    const a = p.routeNodes[e.a]!;
    const b = p.routeNodes[e.b]!;
    const len = Math.hypot(a.x - b.x, a.y - b.y);
    const cur = longest.get(e.routeId);
    if (!cur || len > cur.len) longest.set(e.routeId, { e, len });
  }
  const labelSize = Math.max(px(11), 90);
  const pickEdge = (ev: Konva.KonvaEventObject<MouseEvent>, id: Id) =>
    props.onPick(ev, { kind: 'routeEdge', id });
  // úseky mezi stoupačkami jedním tvarem; stoupačka mezi nimi zachová pořadí kreslení
  const parts: React.ReactNode[] = [];
  let lines: StyledRouteLine[] = [];
  const flush = () => {
    if (lines.length === 0) return;
    parts.push(
      <RouteLines
        key={`lines-${parts.length}`}
        lines={lines}
        fontSize={Math.max(px(10), 80)}
        hitWidth={Math.max(px(10), w * 2)}
        listening={props.pickEdges}
        onClick={pickEdge}
      />,
    );
    lines = [];
  };
  for (const e of edges) {
    const a = p.routeNodes[e.a]!;
    const b = p.routeNodes[e.b]!;
    const isSel = sel?.kind === 'routeEdge' && sel.id === e.id;
    const inSelRoute = !isSel && selRoute !== undefined && e.routeId === selRoute;
    const used = props.occupancy.get(e.id) ?? 0;
    const over = e.maxCables !== null && used > e.maxCables;
    if (e.laying === 'riser') {
      const here = a.floorId === floorId ? a : b;
      const other = here === a ? b : a;
      const up =
        (p.floors[other.floorId]?.elevationMm ?? 0) > (p.floors[floorId]?.elevationMm ?? 0);
      flush();
      parts.push(
        <Group
          key={e.id}
          onClick={(ev) => {
            if (props.pickRisers) props.onPick(ev, { kind: 'routeEdge', id: e.id });
          }}
          listening={props.pickRisers}
          data-testid="route-riser"
        >
          <RegularPolygon
            x={here.x}
            y={here.y}
            sides={3}
            radius={w * 3}
            rotation={up ? 0 : 180}
            fill={isSel ? SELECTED : colorOf(e)}
            opacity={0.85}
          />
          <Text
            x={here.x + w * 3.5}
            y={here.y - w * 2}
            text={`${p.routes[e.routeId]?.label ?? ''} ${up ? '↑' : '↓'} ${p.floors[other.floorId]?.name ?? ''}${used ? ` · ${used}` : ''}`}
            fontSize={Math.max(px(11), 90)}
            fill={LAYING_COLOR.riser}
            listening={false}
          />
        </Group>,
      );
      continue;
    }
    lines.push({
      id: e.id,
      a,
      b,
      color: isSel || inSelRoute ? SELECTED : colorOf(e),
      width: isSel ? w * 1.6 : inSelRoute ? w * 1.3 : w,
      opacity: inSelRoute ? 0.4 : 0.55,
      label:
        used > 0
          ? {
              text: e.maxCables !== null ? `${used}/${e.maxCables}` : String(used),
              color: over ? '#d92d20' : '#344054',
            }
          : null,
    });
  }
  flush();
  return (
    <Group>
      {zones}
      {parts}
      {Object.values(p.passages)
        .filter((x) => x.floorId === floorId)
        .map((x) => {
          // prostup stěnou je v půdorysu vidět shora: jen šířka, u stropu celý otvor
          const r = Math.max(px(6), x.widthMm / 2);
          const color = x.approval ? '#197a3e' : '#b86a00';
          return (
            <Group key={x.id} x={x.x} y={x.y} listening={false} name="passage">
              <Circle radius={r} stroke={color} strokeWidth={Math.max(px(2), 12)} fill="#fff" />
              <Line
                points={[-r * 0.7, r * 0.7, r * 0.7, -r * 0.7]}
                stroke={color}
                strokeWidth={Math.max(px(1.5), 10)}
              />
            </Group>
          );
        })}
      {(props.showLabels ? [...longest.entries()] : []).map(([routeId, { e }]) => {
        const a = p.routeNodes[e.a]!;
        const b = p.routeNodes[e.b]!;
        const d = normalize({ x: b.x - a.x, y: b.y - a.y });
        const off = w + labelSize * 0.9;
        return (
          <Label
            key={`label-${routeId}`}
            x={(a.x + b.x) / 2 - d.y * off}
            y={(a.y + b.y) / 2 + d.x * off}
            offsetX={labelSize * 0.8}
            offsetY={labelSize * 0.6}
            listening={props.pickEdges}
            onClick={(ev) => props.onPick(ev, { kind: 'routeEdge', id: e.id })}
          >
            <Tag
              fill="#fff"
              stroke={selRoute === routeId ? SELECTED : colorOf(e)}
              strokeWidth={Math.max(px(1), 15)}
              cornerRadius={labelSize * 0.25}
            />
            <Text
              text={p.routes[routeId]?.label ?? '?'}
              fontSize={labelSize}
              fontStyle="bold"
              padding={labelSize * 0.2}
              fill="#1d2939"
            />
          </Label>
        );
      })}
      {nodes.length > 0 && (
        <RouteNodes
          nodes={nodes}
          selectedId={sel?.kind === 'routeNode' ? sel.id : null}
          color={SELECTED}
          radius={Math.max(px(4), w * 0.9)}
          strokeWidth={Math.max(px(1.5), w * 0.3)}
          // v nástroji Trasa uzel zachytí klik, aby nevybral úsek pod ním – kreslení z uzlu navazuje
          listening={props.pickNodes || props.pickEdges}
          draggable={props.pickNodes}
          onClick={(ev, id) => {
            if (props.pickNodes) props.onPick(ev, { kind: 'routeNode', id });
          }}
          onDrag={props.onNodeDrag}
          onDragEnd={props.onNodeDragEnd}
        />
      )}
    </Group>
  );
});

/**
 * Kuličky zalomení tras (M4b) – kreslí se nad vodiči, které po trasách vedou. Vybraná hrana je
 * ukáže na celé své trase, vybraný uzel na svých úsecích; posunutí kuličky přidá uzel.
 */
export function RouteBendHandles(props: {
  project: Project;
  floorId: Id;
  px: (n: number) => number;
  selection: Selection;
  onEdgeSplit: (edgeId: Id, at: Point) => void;
  snap: () => Point | null;
}) {
  const { project: p, floorId, px } = props;
  const sel = props.selection;
  const selRoute = sel?.kind === 'routeEdge' ? p.routeEdges[sel.id]?.routeId : undefined;
  if (selRoute === undefined && sel?.kind !== 'routeNode') return null;
  const w = Math.max(px(3), 25);
  return (
    <Group>
      {Object.values(p.routeEdges)
        .filter((e) => {
          const a = p.routeNodes[e.a];
          const b = p.routeNodes[e.b];
          if (!a || !b || e.laying === 'riser' || a.floorId !== floorId) return false;
          return (
            (selRoute !== undefined && e.routeId === selRoute) ||
            (sel?.kind === 'routeNode' && (e.a === sel.id || e.b === sel.id))
          );
        })
        .map((e) => {
          const a = p.routeNodes[e.a]!;
          const b = p.routeNodes[e.b]!;
          return (
            <BendHandles
              key={`split-${e.id}`}
              points={[
                { x: a.x, y: a.y },
                { x: b.x, y: b.y },
              ]}
              editable={() => false}
              radius={Math.max(px(6), w * 1.1)}
              color={SELECTED}
              snap={props.snap}
              name="route-bend"
              magnet={px(10)}
              onSplit={(_, at) => props.onEdgeSplit(e.id, at)}
            />
          );
        })}
    </Group>
  );
}
