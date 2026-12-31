import type { Id, Project } from '@ed/core';
import type { RebarItem } from '@ed/geometry';
import { localToWorld } from './view';

export interface RebarDrawing {
  items: RebarItem[];
  floors: Project['floors'];
  floorId: Id;
  selected: Id | null;
  onPick: (id: Id | null) => void;
}

/** Pruty v půdorysu: podélné čarou, ostatní polohou; vybraná položka výrazně. */
export function RebarShapes({ value, px }: { value: RebarDrawing; px: number }) {
  const { items, floorId, selected } = value;
  const { placement } = value.floors[floorId]!;
  // vybraná položka se kreslí nahoře
  const list = [...items].sort((a, b) => +(a.group.id === selected) - +(b.group.id === selected));
  return (
    <g data-testid="rebar-shapes">
      {list.map(({ group, lines, points }) => {
        const on = group.id === selected;
        const color = on ? '#c62020' : '#33465d';
        return (
          <g key={group.id} data-rebar-id={group.id} opacity={selected && !on ? 0.35 : 1}>
            <title>{[group.mark, group.name].filter(Boolean).join(' · ')}</title>
            {lines
              .filter((l) => l.floorId === floorId)
              .map((l, i) => {
                const [a, b] = [localToWorld(l.a, placement), localToWorld(l.b, placement)];
                return (
                  <g key={i}>
                    <path
                      d={`M${a.x} ${a.y}L${b.x} ${b.y}`}
                      stroke="transparent"
                      strokeWidth={px * 14}
                    />
                    <path
                      d={`M${a.x} ${a.y}L${b.x} ${b.y}`}
                      stroke={color}
                      strokeWidth={px * (on ? 4 : 2)}
                      data-testid="rebar-line"
                    />
                  </g>
                );
              })}
            {points
              .filter((v) => v.floorId === floorId)
              .map((v, i) => {
                const { x, y } = localToWorld(v, placement);
                return (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={px * (on ? 5 : 3.5)}
                    fill={color}
                    stroke="#fff"
                    strokeWidth={px}
                    data-testid="rebar-point"
                  />
                );
              })}
          </g>
        );
      })}
    </g>
  );
}
