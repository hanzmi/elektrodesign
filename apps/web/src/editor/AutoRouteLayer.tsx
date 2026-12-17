import type { Id } from '@ed/core';
import type { CircuitRoutes } from '@ed/electrical';
import { Circle, Group, Label, Line, Tag, Text } from 'react-konva';

const CROSSING = '#d92d20';
const CORRIDOR = 'rgba(102,112,133,0.28)';

/**
 * Trasy v otevřeném panelu Kabelové trasy: koridor je jeden šedý pás s délkou, v něm (a v kolmých
 * odbočkách k prvkům) vedou tenké kabely obvodů, každý svou barvou. Jen kreslí; uzly se táhnou ve
 * vrstvě tras pod ní.
 */
export function AutoRouteLayer(props: {
  routes: CircuitRoutes;
  colors: Map<string, string>;
  /** Klíče vypnutých obvodů. */
  hidden: readonly string[];
  floorId: Id;
  px: (n: number) => number;
  /** Nepoužitý návrh se kreslí čárkovaně. */
  planned: boolean;
}) {
  const { routes, colors, floorId, px } = props;
  const off = new Set(
    routes.circuits.filter((c) => props.hidden.includes(c.circuit.key)).map((c) => c.label),
  );
  const w = Math.max(px(2), 14);
  const gap = w * 1.5;
  const size = Math.max(px(11), 70);
  const visible = <T extends { floorId: Id; circuits: string[] }>(list: readonly T[]): T[] =>
    list
      .filter((s) => s.floorId === floorId)
      .map((s) => ({ ...s, circuits: s.circuits.filter((c) => !off.has(c)) }))
      .filter((s) => s.circuits.length > 0);
  const segments = visible(routes.segments);
  const corridors = visible(routes.corridors);
  return (
    <Group listening={false}>
      {corridors.map((s) => (
        <Line
          key={s.edgeId}
          points={[s.a.x, s.a.y, s.b.x, s.b.y]}
          stroke={CORRIDOR}
          strokeWidth={Math.max(px(10), 80, (s.circuits.length + 1) * gap)}
          lineCap="round"
        />
      ))}
      {segments.flatMap((s) => {
        const n = { x: -(s.b.y - s.a.y) / s.lenMm, y: (s.b.x - s.a.x) / s.lenMm };
        return s.circuits.map((c, i) => {
          const d = (i - (s.circuits.length - 1) / 2) * gap;
          return (
            <Line
              key={`${s.a.x}|${s.a.y}|${s.b.x}|${s.b.y}|${c}`}
              points={[s.a.x + n.x * d, s.a.y + n.y * d, s.b.x + n.x * d, s.b.y + n.y * d]}
              stroke={colors.get(c) ?? '#667085'}
              strokeWidth={w}
              lineCap="round"
              {...(props.planned ? { dash: [w * 3, w * 2] } : {})}
            />
          );
        });
      })}
      {corridors
        // krátké úseky popisek nesou až po přiblížení
        .filter((s) => s.lenMm > size * 4)
        .map((s) => (
          <Label
            key={s.edgeId}
            x={(s.a.x + s.b.x) / 2}
            y={(s.a.y + s.b.y) / 2 + (Math.abs(s.b.y - s.a.y) < 1 ? size * 0.4 : 0)}
          >
            <Tag fill="rgba(255,255,255,0.85)" cornerRadius={size * 0.2} />
            <Text
              text={`${(s.lenMm / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} m`}
              fontSize={size}
              padding={size * 0.15}
              fill="#344054"
            />
          </Label>
        ))}
      {routes.crossings
        .filter((c) => c.floorId === floorId && !c.circuits.some((x) => off.has(x)))
        .map((c) => (
          <Circle
            key={`${c.x}|${c.y}|${c.circuits.join('|')}`}
            x={c.x}
            y={c.y}
            radius={Math.max(px(8), 60)}
            stroke={CROSSING}
            strokeWidth={Math.max(px(2), 14)}
            fill="rgba(217,45,32,0.15)"
          />
        ))}
    </Group>
  );
}
