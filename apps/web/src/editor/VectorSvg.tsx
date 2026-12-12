import type { DrawingItem } from '@ed/electrical';
import { VECTOR_STROKES } from '@ed/io';

/** Položka vektorového výkresu jako SVG (stejně jako export SVG/PDF v `@ed/io/vector`). */
export function VectorItemSvg(props: { i: DrawingItem }) {
  const { i } = props;
  if (i.kind === 'text')
    return (
      <text
        x={i.x}
        y={i.y}
        fontSize={i.size}
        fontWeight={i.bold ? 700 : undefined}
        textAnchor={i.anchor === 'start' ? undefined : i.anchor}
        transform={i.angle ? `rotate(${i.angle} ${i.x} ${i.y})` : undefined}
      >
        {i.text}
      </text>
    );
  const s = VECTOR_STROKES[i.stroke];
  const style = { stroke: s.color, strokeWidth: s.width, strokeDasharray: s.dash?.join(' ') };
  const fill = 'fill' in i && i.fill ? s.color : 'none';
  if (i.kind === 'line') {
    const points = i.pts.map(([x, y]) => `${x},${y}`).join(' ');
    return i.closed ? (
      <polygon points={points} fill={fill} strokeLinejoin="round" {...style} />
    ) : (
      <polyline
        points={points}
        fill={fill}
        strokeLinejoin="round"
        strokeLinecap="round"
        {...style}
      />
    );
  }
  if (i.kind === 'circle') return <circle cx={i.x} cy={i.y} r={i.r} fill={fill} {...style} />;
  return <rect x={i.x} y={i.y} width={i.w} height={i.h} fill={fill} {...style} />;
}
