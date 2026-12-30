import { type SymbolId, symbolShapes } from '@ed/electrical';
import { Circle, Group, Line, Rect, Text } from 'react-konva';

/** Geometrie značek je v doménovém balíčku (M8b); tady se jen vykreslí. */
export { type SymbolId, isRecessed, symbolDepthMm, symbolOf } from '@ed/electrical';

export function CzechSymbol(props: {
  id: SymbolId;
  /** Natočení prvku v půdorysu – texty ve značce se natočí zpět, aby byly čitelné. */
  rotationDeg: number;
  /** Velikost značky v mm (viz symbol-size.ts). */
  size: number;
  centered: boolean;
  color: string;
  strokeWidth: number;
}) {
  const st = {
    stroke: props.color,
    strokeWidth: props.strokeWidth,
    listening: false,
    lineCap: 'round' as const,
    lineJoin: 'round' as const,
  };
  const fill = { fill: props.color, listening: false };
  return (
    <Group>
      {symbolShapes(props.id, props.size, props.centered).map((s, i) => {
        switch (s.kind) {
          case 'line':
            return (
              <Line
                key={i}
                points={s.pts.flat()}
                closed={s.closed ?? false}
                {...st}
                {...(s.fill ? fill : {})}
              />
            );
          case 'circle':
            return (
              <Circle
                key={i}
                x={s.x}
                y={s.y}
                radius={s.r}
                {...(s.stroke ? st : { listening: false })}
                {...(s.fill ? fill : {})}
              />
            );
          case 'rect':
            return (
              <Rect
                key={i}
                x={s.x}
                y={s.y}
                width={s.w}
                height={s.h}
                {...(s.stroke ? st : { listening: false })}
                {...(s.fill ? fill : {})}
              />
            );
          case 'text':
            return (
              <Text
                key={i}
                x={s.x}
                y={s.y}
                width={4 * s.size}
                height={s.size}
                offsetX={2 * s.size}
                offsetY={s.size / 2}
                align="center"
                verticalAlign="middle"
                text={s.text}
                fontSize={s.size}
                rotation={-props.rotationDeg}
                {...fill}
              />
            );
        }
      })}
    </Group>
  );
}
