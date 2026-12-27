import type { Point } from '@ed/core';
import { orthoSnap, perpendicularShift, shiftSegment } from '@ed/geometry';
import type Konva from 'konva';
import { useState } from 'react';
import { Circle, Group } from 'react-konva';
import { Line } from './planShapes';

/**
 * Zalamování lomené čáry (M4b): uprostřed každého úseku je kulička; jejím posunutím vznikne nový
 * bod a úsek se rozdělí na dva (s novými kuličkami), takže čáru jde dělit libovolně. Upravitelné
 * body jdou táhnout, dvojklik je odebere. Během tažení se ukazuje náhled. Magnet srovná bod
 * na pravý úhel k sousedům (vodicí čára; Alt magnet vypne). Je-li `onShift`, jde táhnout i celý
 * úsek – kolmo ke svému směru, koncové body čáry zůstávají a přibude k nim ohyb.
 */
export function BendHandles(props: {
  points: Point[];
  /** Které vnitřní body jsou upravitelné (táhnout, dvojklikem odebrat). */
  editable: (index: number) => boolean;
  radius: number;
  color: string;
  /** Přichycení bodu pod ukazatelem (mřížka, stěny); null = bez přichycení. */
  snap: () => Point | null;
  /** Tolerance magnetu na pravý úhel v mm (0 = vypnuto). */
  magnet: number;
  onSplit: (segment: number, at: Point) => void;
  /** Posun celého úseku o vektor (už kolmý k úseku). */
  onShift?: ((segment: number, by: Point) => void) | undefined;
  onMove?: ((index: number, at: Point) => void) | undefined;
  onRemove?: ((index: number) => void) | undefined;
  /** Klik na kuličku bez tažení (např. jako klik na samotnou čáru). */
  onClick?: (() => void) | undefined;
  activeIndex?: number | undefined;
  onPointClick?: ((index: number) => void) | undefined;
  name: string;
}) {
  const { points: pts, radius: r, color } = props;
  const [preview, setPreview] = useState<Point[] | null>(null);
  const [guides, setGuides] = useState<{ to: Point; from: Point[] } | null>(null);
  const tol = (ev: Konva.KonvaEventObject<DragEvent>) => (ev.evt.altKey ? 0 : props.magnet);
  const at = (ev: Konva.KonvaEventObject<DragEvent>, neighbors: Point[]): Point => {
    const g = orthoSnap(props.snap() ?? ev.target.position(), neighbors, tol(ev));
    ev.target.position(g.point);
    setGuides(g.guides.length > 0 ? { to: g.point, from: g.guides } : null);
    return g.point;
  };
  const end = () => {
    setPreview(null);
    setGuides(null);
  };
  const cursor = (ev: Konva.KonvaEventObject<MouseEvent>, c: string) => {
    const el = ev.target.getStage()?.container();
    if (el) el.style.cursor = c;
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
      {guides?.from.map((g, k) => (
        <Line
          key={`g-${k}`}
          points={[g.x, g.y, guides.to.x, guides.to.y]}
          stroke={color}
          strokeWidth={r * 0.2}
          dash={[r * 0.8, r * 0.8]}
          opacity={0.7}
          listening={false}
        />
      ))}
      {props.onShift &&
        pts.slice(0, -1).map((a, i) => {
          const b = pts[i + 1]!;
          const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
          const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const others = pts.filter((_, k) => k !== i && k !== i + 1);
          const shift = (ev: Konva.KonvaEventObject<DragEvent>): Point => {
            const d = perpendicularShift(a, b, ev.target.position());
            const g = orthoSnap({ x: m.x + d.x, y: m.y + d.y }, others, tol(ev));
            const snapped = horizontal
              ? { x: 0, y: g.point.y - m.y }
              : { x: g.point.x - m.x, y: 0 };
            const hit = g.guides.filter((q) =>
              horizontal ? q.y === g.point.y : q.x === g.point.x,
            );
            ev.target.position(snapped);
            setGuides(
              hit.length > 0 ? { to: { x: m.x + snapped.x, y: m.y + snapped.y }, from: hit } : null,
            );
            return snapped;
          };
          return (
            <Line
              key={`s-${i}-${Math.round(m.x)}-${Math.round(m.y)}`}
              points={[a.x, a.y, b.x, b.y]}
              stroke="transparent"
              strokeWidth={r}
              hitStrokeWidth={r * 2}
              draggable
              name={`${props.name}-segment`}
              onMouseDown={stop}
              onClick={click}
              onMouseEnter={(ev) => cursor(ev, horizontal ? 'ns-resize' : 'ew-resize')}
              onMouseLeave={(ev) => cursor(ev, '')}
              onDragMove={(ev) => setPreview(shiftSegment(pts, i, shift(ev)))}
              onDragEnd={(ev) => {
                const d = shift(ev);
                end();
                ev.target.position({ x: 0, y: 0 });
                if (d.x !== 0 || d.y !== 0)
                  props.onShift?.(i, { x: Math.round(d.x), y: Math.round(d.y) });
              }}
            />
          );
        })}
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
              const s = at(ev, [a, b]);
              setPreview([...pts.slice(0, i + 1), s, ...pts.slice(i + 1)]);
            }}
            onDragEnd={(ev) => {
              const s = round(ev.target.position());
              end();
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
            fill={props.activeIndex === i ? '#e8710a' : color}
            stroke="#fff"
            strokeWidth={r * 0.3}
            draggable={props.onMove !== undefined}
            name={`${props.name}-point`}
            onMouseDown={stop}
            onClick={(ev) => {
              if (props.onPointClick) {
                stop(ev);
                props.onPointClick(i);
              } else click(ev);
            }}
            onDblClick={(ev) => {
              ev.cancelBubble = true;
              props.onRemove?.(i);
            }}
            onDragMove={(ev) => {
              const s = at(ev, [pts[i - 1]!, pts[i + 1]!]);
              setPreview(pts.map((q, k) => (k === i ? s : q)));
            }}
            onDragEnd={(ev) => {
              const s = round(ev.target.position());
              end();
              ev.target.position(p);
              props.onMove?.(i, s);
            }}
          />
        ),
      )}
    </Group>
  );
}
