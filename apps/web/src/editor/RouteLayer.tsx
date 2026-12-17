import type { Id, Point, Project, RouteLaying } from '@ed/core';
import { floorWalls, normalize } from '@ed/geometry';
import { wallZoneBands } from '@ed/electrical';
import type { RulesProfile } from '@ed/rules';
import type Konva from 'konva';
import { Circle, Group, Label, Line, RegularPolygon, Tag, Text } from 'react-konva';
import type { Selection } from '../store';
import { BendHandles } from './BendHandles';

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
 * nástrojem Výběr), stoupačky se šipkou a instalační zóny jako pásy podél stěn.
 */
export function RouteLayer(props: {
  project: Project;
  floorId: Id;
  px: (n: number) => number;
  selection: Selection;
  /** Co jde kliknutím vybrat: úseky (a štítky tras), uzly, stoupačky. */
  pick: { edges: boolean; nodes: boolean; risers: boolean };
  /** Klik na věc trasy; vrátí false, když se klik má pustit dál (Ctrl+klik v nástroji kreslí). */
  onPick: (ev: Konva.KonvaEventObject<MouseEvent>, s: NonNullable<Selection>) => boolean;
  occupancy: Map<Id, number>;
  /** Štítky tras (T1…); panel Kabelové trasy místo nich píše délky. */
  showLabels: boolean;
  showZones: boolean;
  profile: RulesProfile;
  onNodeDrag: (id: Id, e: Konva.KonvaEventObject<DragEvent>) => Point | null;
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
  return (
    <Group>
      {zones}
      {edges.map((e) => {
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
          return (
            <Group
              key={e.id}
              onClick={(ev) => {
                if (props.pick.risers) props.onPick(ev, { kind: 'routeEdge', id: e.id });
              }}
              listening={props.pick.risers}
              data-testid="route-riser"
            >
              <RegularPolygon
                x={here.x}
                y={here.y}
                sides={3}
                radius={w * 3}
                rotation={up ? 0 : 180}
                fill={isSel ? SELECTED : LAYING_COLOR.riser}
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
            </Group>
          );
        }
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return (
          <Group key={e.id}>
            <Line
              points={[a.x, a.y, b.x, b.y]}
              stroke={isSel || inSelRoute ? SELECTED : LAYING_COLOR[e.laying]}
              strokeWidth={isSel ? w * 1.6 : inSelRoute ? w * 1.3 : w}
              opacity={inSelRoute ? 0.4 : 0.55}
              lineCap="round"
              hitStrokeWidth={Math.max(px(10), w * 2)}
              listening={props.pick.edges}
              onClick={(ev) => props.onPick(ev, { kind: 'routeEdge', id: e.id })}
              data-testid="route-edge"
            />
            {used > 0 && (
              <Text
                x={mid.x}
                y={mid.y}
                text={e.maxCables !== null ? `${used}/${e.maxCables}` : String(used)}
                fontSize={Math.max(px(10), 80)}
                fontStyle="bold"
                fill={over ? '#d92d20' : '#344054'}
                listening={false}
                data-testid="route-occupancy"
              />
            )}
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
            listening={props.pick.edges}
            onClick={(ev) => props.onPick(ev, { kind: 'routeEdge', id: e.id })}
          >
            <Tag
              fill="#fff"
              stroke={selRoute === routeId ? SELECTED : LAYING_COLOR[e.laying]}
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
      {nodes.map((n) => {
        const isSel = sel?.kind === 'routeNode' && sel.id === n.id;
        return (
          <Circle
            key={n.id}
            x={n.x}
            y={n.y}
            radius={Math.max(px(4), w * 0.9)}
            fill={isSel ? SELECTED : '#fff'}
            stroke={SELECTED}
            strokeWidth={Math.max(px(1.5), w * 0.3)}
            // v nástroji Trasa uzel zachytí klik, aby nevybral úsek pod ním – kreslení z uzlu navazuje
            listening={props.pick.nodes || props.pick.edges}
            draggable={props.pick.nodes && !n.locked}
            onClick={(ev) => {
              if (props.pick.nodes) props.onPick(ev, { kind: 'routeNode', id: n.id });
            }}
            onDragMove={(ev) => {
              const pos = props.onNodeDrag(n.id, ev);
              if (pos) ev.target.position(pos);
            }}
            onDragEnd={(ev) => props.onNodeDragEnd(n.id, ev.target.position())}
            data-testid="route-node"
          />
        );
      })}
    </Group>
  );
}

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
