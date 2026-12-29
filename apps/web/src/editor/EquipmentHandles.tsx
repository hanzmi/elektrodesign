import { equipmentClearances } from '@ed/geometry';
import type { Equipment, Point, Project, Id } from '@ed/core';
import { Circle, Group, Text } from 'react-konva';
import { Line } from './planShapes';
import { useRef } from 'react';
import type Konva from 'konva';

export function alignEdges(
  box: Point & Pick<Equipment, 'widthMm' | 'heightMm'>,
  project: Project,
  floor: Id | null,
  tolerance: number,
) {
  let dx = Infinity,
    dy = Infinity;
  const { x, y, widthMm: w, heightMm: h } = box;
  for (const wall of Object.values(project.walls)) {
    if (wall.floorId !== floor) continue;
    const a = project.wallNodes[wall.startNode],
      b = project.wallNodes[wall.endNode];
    if (!a || !b) continue;
    const r = wall.thicknessMm / 2;
    if (a.x === b.x && y + h > Math.min(a.y, b.y) && y < Math.max(a.y, b.y)) {
      const delta = x + w / 2 < a.x ? a.x - r - w - x : a.x + r - x;
      if (Math.abs(delta) < Math.abs(dx)) dx = delta;
    }
    if (a.y === b.y && x + w > Math.min(a.x, b.x) && x < Math.max(a.x, b.x)) {
      const delta = y + h / 2 < a.y ? a.y - r - h - y : a.y + r - y;
      if (Math.abs(delta) < Math.abs(dy)) dy = delta;
    }
  }
  return {
    lockX: Math.abs(dx) <= tolerance,
    lockY: Math.abs(dy) <= tolerance,
    x: x + (Math.abs(dx) <= tolerance ? dx : 0),
    y: y + (Math.abs(dy) <= tolerance ? dy : 0),
  };
}

export function EquipmentHandles({
  item,
  px,
  preview,
  save,
}: {
  item: Equipment;
  px: (n: number) => number;
  preview: (e: Equipment | null) => void;
  save: (e: Equipment) => void;
}) {
  const draft = useRef<Equipment | null>(null);
  const { widthMm: w, heightMm: h } = item;
  const color = '#0078be';
  const controls = [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
    [w / 2, -px(32)],
  ] as const;
  function rotate(n: number) {
    const swap = Math.abs(n) % 2 === 1;
    return {
      ...item,
      turns: ((item.turns ?? 0) + n + 4) % 4,
      ...(swap
        ? { x: item.x + (w - h) / 2, y: item.y + (h - w) / 2, widthMm: h, heightMm: w }
        : {}),
    };
  }
  function change(ev: Konva.KonvaEventObject<DragEvent>, index: number) {
    ev.cancelBubble = true;
    const p = ev.target.getParent()?.getRelativePointerPosition();
    if (!p) return;
    const left = index % 2 === 0,
      top = index < 2;
    const widthMm = Math.max(1, Math.round(left ? w - p.x : p.x));
    const heightMm = Math.max(1, Math.round(top ? h - p.y : p.y));
    const next =
      index === 4
        ? rotate(Math.round((Math.atan2(p.x - w / 2, h / 2 - p.y) * 2) / Math.PI))
        : {
            ...item,
            widthMm,
            heightMm,
            x: item.x + (left ? w - widthMm : 0),
            y: item.y + (top ? h - heightMm : 0),
          };
    draft.current = next;
    preview(next);
  }
  return (
    <Group>
      <Line
        points={[w / 2, 0, w / 2, -px(32)]}
        stroke={color}
        strokeWidth={px(1.5)}
        listening={false}
      />
      {controls.map(([x, y], i) => (
        <Circle
          key={i}
          x={x}
          y={y}
          radius={px(i === 4 ? 11 : 5)}
          hitStrokeWidth={px(9)}
          fill={i === 4 ? color : 'white'}
          stroke={color}
          strokeWidth={px(2)}
          draggable
          name="handle"
          onClick={(ev) => {
            ev.cancelBubble = true;
            if (i === 4) save(rotate(1));
          }}
          onDragStart={(ev) => {
            ev.cancelBubble = true;
            draft.current = null;
          }}
          onDragMove={(ev) => change(ev, i)}
          onDragEnd={(ev) => {
            ev.cancelBubble = true;
            ev.target.position({ x, y });
            preview(null);
            if (draft.current) save(draft.current);
            draft.current = null;
          }}
        />
      ))}
      <Text
        listening={false}
        x={w / 2 - px(10)}
        y={-px(41)}
        width={px(20)}
        align="center"
        fontSize={px(18)}
        fill="white"
        text="↻"
      />
    </Group>
  );
}

type ClearanceItem = Point & Pick<Equipment, 'widthMm' | 'heightMm' | 'floorId' | 'locked'>;

/** Odstupy společného obrysu prvků od stěn; null u prvků z různých podlaží. */
function clearancesOf(items: readonly ClearanceItem[], project: Project) {
  const first = items[0];
  if (!first || items.some((item) => item.floorId !== first.floorId)) return null;
  const x = Math.min(...items.map((item) => item.x));
  const y = Math.min(...items.map((item) => item.y));
  const w = Math.max(...items.map((item) => item.x + item.widthMm)) - x;
  const h = Math.max(...items.map((item) => item.y + item.heightMm)) - y;
  const walls = Object.values(project.walls).flatMap((wall) => {
    if (wall.floorId !== first.floorId) return [];
    const a = project.wallNodes[wall.startNode],
      b = project.wallNodes[wall.endNode];
    return a && b ? [{ a, b, thicknessMm: wall.thicknessMm }] : [];
  });
  return { x, y, w, h, ...equipmentClearances({ x, y, widthMm: w, heightMm: h }, walls) };
}

/** Rohy ploch, které na podlaží zabírají kóty z `Clearances` (čára i s popiskem). */
export function clearanceAreas(
  items: readonly ClearanceItem[],
  project: Project,
  px: (n: number) => number,
): Point[][] {
  return (clearancesOf(items, project)?.spans ?? []).flatMap(([a, b, c, d], i) => {
    const length = c - a + d - b;
    if (!Number.isFinite(length)) return [];
    // popisek je široký 76 px: u vodorovné kóty nad čárou, u svislé vpravo od ní
    const label = Math.max(length, px(i < 2 ? 76 : 14));
    const mid = length / 2;
    const [x0, y0, x1, y1] =
      i < 2
        ? [a + mid - label / 2, b - px(18), a + mid + label / 2, b + px(4)]
        : [a - px(6), b + mid - label / 2, a + px(90), b + mid + label / 2];
    return [
      [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ],
    ];
  });
}

export function Clearances({
  edit,
  items,
  project,
  px,
}: {
  items: ClearanceItem[];
  project: Project;
  edit: (at: Point, length: number, apply: (v: number) => Point | null) => void;
  px: (n: number) => number;
}) {
  const gaps = clearancesOf(items, project);
  if (!gaps) return null;
  const locked = items.some((item) => item.locked);
  const { x, y, w, h, left, right, top, bottom, spans } = gaps;
  return (
    <Group listening={!locked}>
      {spans.map(([a, b, c, d], i) => {
        const length = c - a + d - b;
        if (!Number.isFinite(length)) return null;
        const color = '#07588c';
        const at =
          i < 2 ? { x: a + length / 2, y: b - px(11) } : { x: a + px(52), y: b + length / 2 };
        const reposition = (v: number) => {
          if (!Number.isFinite(v) || v < 0) return null;
          const nx = i === 0 ? left + v : i === 1 ? right - w - v : x;
          const ny = i === 2 ? top + v : i === 3 ? bottom - h - v : y;
          if (nx < left || nx + w > right || ny < top || ny + h > bottom) return null;
          return { x: nx - x, y: ny - y };
        };

        return (
          <Group key={i} x={a} y={b} rotation={i < 2 ? 0 : 90}>
            <Line
              listening={false}
              points={[0, 0, length, 0]}
              stroke={color}
              strokeWidth={px(1)}
              dash={[px(4), px(3)]}
            />
            {[0, length].map((v, j) => (
              <Line
                listening={false}
                key={j}
                points={[v, -px(4), v, px(4)]}
                stroke={color}
                strokeWidth={px(1.5)}
              />
            ))}
            <Text
              name="handle"
              onClick={(ev) => {
                ev.cancelBubble = true;
                edit(at, length, reposition);
              }}
              onTap={(ev) => {
                ev.cancelBubble = true;
                edit(at, length, reposition);
              }}
              textDecoration={locked ? '' : 'underline'}
              rotation={i < 2 ? 0 : -90}
              x={length / 2 - px(i < 2 ? 38 : 6)}
              y={-px(i < 2 ? 17 : 14)}
              width={px(76)}
              text={Math.round(length) + ' mm'}
              align="center"
              fontSize={px(12)}
              fill={color}
            />
          </Group>
        );
      })}
    </Group>
  );
}
