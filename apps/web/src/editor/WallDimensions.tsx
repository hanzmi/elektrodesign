import type { Id, Point, Project } from '@ed/core';
import { add, normalize, scale, sub, wallFaceDimensions } from '@ed/geometry';
import { Group, Line, Text } from 'react-konva';

const COLORS = { interior: '#175cd3', exterior: '#344054' };

/**
 * Vnitřní a venkovní kóty stěny: na každém líci řetězec úseků, kóta vynesená kousek před líc.
 * Vnitřní (do místnosti) modře, venkovní tmavě šedě.
 */
export function WallDimensions(props: {
  project: Project;
  floorId: Id;
  wallId: Id;
  isInside: (p: Point) => boolean;
  px: (n: number) => number;
}) {
  const { px } = props;
  const dims = wallFaceDimensions(props.project, props.floorId, props.wallId, props.isInside);
  if (!dims) return null;
  const flat = (...ps: Point[]) => ps.flatMap((p) => [p.x, p.y]);
  return (
    <Group listening={false}>
      {dims.sides.flatMap((side) =>
        side.spans
          .filter((s) => s.lengthMm > 0.5)
          .map((s, i) => {
            const color = side.interior ? COLORS.interior : COLORS.exterior;
            const off = scale(side.normal, px(side.interior ? 16 : 26));
            const p1 = add(s.a, off);
            const p2 = add(s.b, off);
            const u = normalize(sub(s.b, s.a));
            const tick = scale(add(u, side.normal), px(4));
            const mid = scale(add(p1, p2), 0.5);
            let angle = (Math.atan2(u.y, u.x) * 180) / Math.PI;
            if (angle > 90 || angle <= -90) angle += 180;
            // text nad kótovací čarou, na straně odvrácené od stěny
            const textAt = add(mid, scale(side.normal, px(9)));
            return (
              <Group
                key={`${side.side}-${i}`}
                name={`wall-dimension-${side.interior ? 'in' : 'out'}`}
              >
                {[s.a, s.b].map((p, k) => (
                  <Line
                    key={k}
                    points={flat(p, add(p, scale(side.normal, px(side.interior ? 20 : 30))))}
                    stroke={color}
                    strokeWidth={px(0.6)}
                  />
                ))}
                <Line points={flat(p1, p2)} stroke={color} strokeWidth={px(1)} />
                {[p1, p2].map((p, k) => (
                  <Line
                    key={`t${k}`}
                    points={flat(sub(p, tick), add(p, tick))}
                    stroke={color}
                    strokeWidth={px(1.5)}
                  />
                ))}
                <Text
                  x={textAt.x}
                  y={textAt.y}
                  rotation={angle}
                  width={px(90)}
                  offsetX={px(45)}
                  offsetY={px(7)}
                  align="center"
                  text={String(Math.round(s.lengthMm))}
                  fontSize={px(12)}
                  fontStyle="bold"
                  fill={color}
                />
              </Group>
            );
          }),
      )}
    </Group>
  );
}
