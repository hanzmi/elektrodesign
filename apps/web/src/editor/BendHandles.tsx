import type { Point } from '@ed/core';
import type Konva from 'konva';
import { useState } from 'react';
import { Circle, Group, Line } from 'react-konva';

/**
 * Zalamování lomené čáry (M4b): uprostřed každého úseku je kulička; jejím posunutím vznikne nový
 * bod a úsek se rozdělí na dva (s novými kuličkami), takže čáru jde dělit libovolně. Upravitelné
 * body jdou táhnout, dvojklik je odebere. Během tažení se ukazuje náhled.
 */
export function BendHandles(props: {
  points: Point[];
  /** Které vnitřní body jsou upravitelné (táhnout, dvojklikem odebrat). */
  editable: (index: number) => boolean;
  radius: number;
  color: string;
  /** Přichycení bodu pod ukazatelem (mřížka, stěny); null = bez přichycení. */
  snap: () => Point | null;
  onSplit: (segment: number, at: Point) => void;
  onMove?: ((index: number, at: Point) => void) | undefined;
  onRemove?: ((index: number) => void) | undefined;
  /** Klik na kuličku bez tažení (např. jako klik na samotnou čáru). */
  onClick?: (() => void) | undefined;
  name: string;
}) {
  const { points: pts, radius: r, color } = props;
  const [preview, setPreview] = useState<Point[] | null>(null);
  const at = (ev: Konva.KonvaEventObject<DragEvent>): Point => {
    const s = props.snap() ?? ev.target.position();
    ev.target.position(s);
    return s;
  };
  const round = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });
  const stop = (ev: Konva.KonvaEventObject<MouseEvent>) => {
    ev.cancelBubble = true;
  };
  const click = (ev: Konva.KonvaEventObject<MouseEvent>) => {
    ev.cancelBubble = true;
    props.onClick?.();
  };
  return (
    <Group>
      {preview && (
        <Line
          points={preview.flatMap((p) => [p.x, p.y])}
          stroke={color}
          strokeWidth={r * 0.5}
          dash={[r * 1.5, r]}
          opacity={0.8}
          lineJoin="round"
          listening={false}
        />
      )}
      {pts.slice(0, -1).map((a, i) => {
        const b = pts[i + 1]!;
        if (Math.hypot(b.x - a.x, b.y - a.y) < r * 5) return null;
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return (
          <Circle
            key={`m-${i}-${Math.round(m.x)}-${Math.round(m.y)}`}
            x={m.x}
            y={m.y}
            radius={r * 0.75}
            fill="#fff"
            stroke={color}
            strokeWidth={r * 0.3}
            draggable
            name={`${props.name}-mid`}
            onMouseDown={stop}
            onClick={click}
            onDragMove={(ev) => {
              const s = at(ev);
              setPreview([...pts.slice(0, i + 1), s, ...pts.slice(i + 1)]);
            }}
            onDragEnd={(ev) => {
              const s = round(ev.target.position());
              setPreview(null);
              ev.target.position(m);
              props.onSplit(i, s);
            }}
          />
        );
      })}
      {pts.map((p, i) =>
        i === 0 || i === pts.length - 1 || !props.editable(i) ? null : (
          <Circle
            key={`v-${i}-${Math.round(p.x)}-${Math.round(p.y)}`}
            x={p.x}
            y={p.y}
            radius={r}
            fill={color}
            stroke="#fff"
            strokeWidth={r * 0.3}
            draggable={props.onMove !== undefined}
            name={`${props.name}-point`}
            onMouseDown={stop}
            onClick={click}
            onDblClick={(ev) => {
              ev.cancelBubble = true;
              props.onRemove?.(i);
            }}
            onDragMove={(ev) => {
              const s = at(ev);
              setPreview(pts.map((q, k) => (k === i ? s : q)));
            }}
            onDragEnd={(ev) => {
              const s = round(ev.target.position());
              setPreview(null);
              ev.target.position(p);
              props.onMove?.(i, s);
            }}
          />
        ),
      )}
    </Group>
  );
}
