import type { Id, Point, Project } from '@ed/core';
import { type FaceSpan, add, normalize, scale, sub, wallFaceDimensions } from '@ed/geometry';
import { Group, Text } from 'react-konva';
import { Line } from './planShapes';
import { type LabelBox, dimensionTextAt } from './label-layout';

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
  /** Značky a popisky prvků, kterým se hodnota kóty vyhne. */
  taken: LabelBox[];
  /** Kóty jde přepsat kliknutím na hodnotu (ne během tažení). */
  editable: boolean;
  onEdit: (span: FaceSpan, at: Point) => void;
}) {
  const { px } = props;
  const dims = wallFaceDimensions(props.project, props.floorId, props.wallId, props.isInside);
  if (!dims) return null;
  const flat = (...ps: Point[]) => ps.flatMap((p) => [p.x, p.y]);
  return (
    <Group listening={props.editable}>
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
            let angle = (Math.atan2(u.y, u.x) * 180) / Math.PI;
            if (angle > 90 || angle <= -90) angle += 180;
            // text nad kótovací čarou, na straně odvrácené od stěny
            const lift = scale(side.normal, px(9));
            const value = String(Math.round(s.lengthMm));
            const textAt = dimensionTextAt(
              add(p1, lift),
              add(p2, lift),
              value,
              px(12),
              props.taken,
            );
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
                    listening={false}
                  />
                ))}
                <Line points={flat(p1, p2)} stroke={color} strokeWidth={px(1)} listening={false} />
                {[p1, p2].map((p, k) => (
                  <Line
                    key={`t${k}`}
                    points={flat(sub(p, tick), add(p, tick))}
                    stroke={color}
                    strokeWidth={px(1.5)}
                    listening={false}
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
                  text={value}
                  fontSize={px(12)}
                  fontStyle="bold"
                  fill={color}
                  // bílý obrys: čitelné i přes čáru vodiče
                  stroke="#fff"
                  name="handle"
                  strokeWidth={px(3)}
                  fillAfterStrokeEnabled
                  onMouseEnter={(e) => {
                    const st = e.target.getStage();
                    if (st) st.container().style.cursor = 'text';
                  }}
                  onMouseLeave={(e) => {
                    const st = e.target.getStage();
                    if (st) st.container().style.cursor = '';
                  }}
                  onClick={(e) => {
                    e.cancelBubble = true;
                    props.onEdit(s, textAt);
                  }}
                />
              </Group>
            );
          }),
      )}
    </Group>
  );
}
