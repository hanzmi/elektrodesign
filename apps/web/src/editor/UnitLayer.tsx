import type { Id, PipeMedium, Point, Project, UnitKind } from '@ed/core';
import { UNIT_PORTS, isEarthingUnit } from '@ed/services';
import type Konva from 'konva';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Circle, Group, Rect, Text } from 'react-konva';
import type { Selection } from '../store';

export const MEDIUM_COLOR: Record<PipeMedium, string> = {
  supplyAir: '#1c7ed6',
  extractAir: '#b86a00',
  outdoorAir: '#2b8a3e',
  exhaustAir: '#7a4b1f',
  cold: '#0b78d0',
  hot: '#c92a2a',
  circulation: '#c2255c',
  irrigation: '#0c8599',
  sewage: '#6b4a2b',
  electrode: '#4d7c0f',
  airTermination: '#7a5af8',
  downConductor: '#155eef',
  bonding: '#5f6c00',
};
const SOURCES: readonly UnitKind[] = [
  'ahu',
  'waterInlet',
  'waterHeater',
  'sewerOutlet',
  'irrigationValve',
  'manifold',
];

/** Zařízení TZB v půdorysu: zdroje čtvercem, koncové prvky kruhem, uvnitř zkratka. */
export const UnitLayer = memo(function UnitLayer(props: {
  project: Project;
  floorId: Id;
  px: (n: number) => number;
  selection: Selection;
  pick: boolean;
  onPick: (ev: Konva.KonvaEventObject<MouseEvent>, s: NonNullable<Selection>) => boolean;
  onMove: (id: Id, pos: Point) => void;
}) {
  const { t } = useTranslation();
  const { project: p, floorId, px } = props;
  const r = Math.max(px(11), 130);
  return (
    <>
      {Object.values(p.units)
        .filter((u) => u.floorId === floorId)
        .map((u) => {
          const color = UNIT_PORTS[u.kind][0]
            ? MEDIUM_COLOR[UNIT_PORTS[u.kind][0]!.medium]
            : isEarthingUnit(u.kind)
              ? MEDIUM_COLOR.electrode
              : '#c4320a';
          const selected = props.selection?.kind === 'unit' && props.selection.id === u.id;
          const shape = {
            fill: '#fff',
            stroke: selected ? '#175cd3' : color,
            strokeWidth: selected ? px(3) : Math.max(px(1.5), 12),
          };
          return (
            <Group
              key={u.id}
              x={u.x}
              y={u.y}
              name="unit"
              listening={props.pick}
              draggable={props.pick && !u.locked}
              onClick={(e) => props.onPick(e, { kind: 'unit', id: u.id })}
              onDragEnd={(e) => {
                const { x, y } = e.target.position();
                // poloha je v modelu; když příkaz neprojde, značka se vrátí
                e.target.position({ x: u.x, y: u.y });
                props.onMove(u.id, { x: Math.round(x), y: Math.round(y) });
              }}
            >
              {SOURCES.includes(u.kind) ? (
                <Rect x={-r} y={-r} width={2 * r} height={2 * r} {...shape} />
              ) : (
                <Circle radius={r} {...shape} />
              )}
              <Text
                text={t(`services.short.${u.kind}`)}
                x={-r}
                y={-r}
                width={2 * r}
                height={2 * r}
                align="center"
                verticalAlign="middle"
                fontSize={r * 0.8}
                fill={color}
              />
              {u.name && (
                <Text
                  text={u.name}
                  x={-r * 6}
                  y={r * 1.15}
                  width={r * 12}
                  align="center"
                  fontSize={r * 0.8}
                  fill="#344054"
                />
              )}
            </Group>
          );
        })}
    </>
  );
});
