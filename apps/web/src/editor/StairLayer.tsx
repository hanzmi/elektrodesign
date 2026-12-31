import { type Id, type Project, saveStair } from '@ed/core';
import { floorRiseMm, stairBox, stairTakeoff } from '@ed/geometry';
import type Konva from 'konva';
import { Group, Text } from 'react-konva';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { alignEdges } from './EquipmentHandles';
import { Line } from './planShapes';

const INK = '#5c6b7a';

/** Schodiště v půdorysu: stupně, výstupní čára a rozměry; ve vyšším podlaží jen obrys otvoru. */
export function StairLayer(props: {
  project: Project;
  floorId: Id;
  px: (n: number) => number;
  /** Tažení a otevření okna jen s nástrojem Výběr. */
  active: boolean;
  /** Vzdálenost přichycení ke stěně; 0 = nepřichytávat. */
  snapMm: number;
}) {
  const { project: p, floorId, px, active, snapMm } = props;
  const dispatch = useProjectStore((s) => s.dispatch);
  const elevation = p.floors[floorId]?.elevationMm;
  return (
    <>
      {(p.stairs ?? []).map((s) => {
        const below = p.floors[s.floorId];
        const own = s.floorId === floorId;
        const arrives =
          !own && below && elevation === below.elevationMm + (floorRiseMm(p, s.floorId) ?? NaN);
        if (!own && !arrives) return null;
        const t = stairTakeoff(p, s);
        const flat = (o: readonly { x: number; y: number }[]) =>
          o.flatMap((q) => [q.x - s.x, q.y - s.y]);
        const box = stairBox(t.outline);
        const end = t.line.at(-1)!;
        const before = t.line.at(-2)!;
        const len = Math.hypot(end.x - before.x, end.y - before.y) || 1;
        const u = { x: (end.x - before.x) / len, y: (end.y - before.y) / len };
        const barb = (k: number) => ({
          x: end.x - u.x * px(9) - u.y * px(5) * k,
          y: end.y - u.y * px(9) + u.x * px(5) * k,
        });
        const drag = (ev: Konva.KonvaEventObject<DragEvent>) => {
          const node = ev.target;
          const at = {
            ...box,
            x: box.x + node.x() - s.x,
            y: box.y + node.y() - s.y,
          };
          const q = snapMm && !ev.evt.shiftKey ? alignEdges(at, p, floorId, snapMm) : at;
          const to = {
            x: Math.round(node.x() + q.x - at.x),
            y: Math.round(node.y() + q.y - at.y),
          };
          node.position(to);
          return to;
        };
        return (
          <Group
            key={s.id}
            name="stair"
            x={s.x}
            y={s.y}
            listening={active && own}
            draggable={active && own}
            onDragMove={drag}
            onDragEnd={(ev) => {
              ev.cancelBubble = true;
              dispatch(saveStair({ id: s.id, ...drag(ev) }));
            }}
            onClick={(ev) => {
              if (ev.evt.button !== 0) return;
              ev.cancelBubble = true;
              useNavStore.setState({ dialog: 'stairs' });
            }}
          >
            <Line
              points={flat(t.outline)}
              closed
              stroke={INK}
              strokeWidth={px(own ? 1.5 : 1)}
              fill={own ? '#ffffff80' : 'transparent'}
              dash={own ? [] : [px(6), px(4)]}
            />
            {own &&
              t.steps.map((x, i) => (
                <Line
                  key={i}
                  points={flat(x.polygon)}
                  closed
                  stroke={INK}
                  strokeWidth={px(0.75)}
                  listening={false}
                />
              ))}
            {own && (
              <>
                <Line
                  points={flat([...t.line, barb(1), end, barb(-1)])}
                  stroke={INK}
                  strokeWidth={px(1.5)}
                  listening={false}
                />
                <Text
                  x={box.x - s.x}
                  y={box.y + box.heightMm - s.y + px(4)}
                  text={[
                    s.name,
                    t.riserMm !== null &&
                      `${t.risers} × ${Math.round(t.riserMm)}/${Math.round(s.treadMm)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  fontSize={px(12)}
                  fill={INK}
                  listening={false}
                />
              </>
            )}
          </Group>
        );
      })}
    </>
  );
}
