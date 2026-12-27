import type { Id, Point, RouteNode } from '@ed/core';
import type Konva from 'konva';
import { memo, useRef, useState } from 'react';
import { Shape } from 'react-konva';
import { type RouteLine, lineAt, nodeAt } from './routeHit';

/** Úsek s barvou, šířkou a popiskem obsazení. */
export interface StyledRouteLine extends RouteLine {
  color: string;
  width: number;
  opacity: number;
  label: { text: string; color: string } | null;
}

/**
 * Úseky tras jedním tvarem. Na podlaží jich bývají tisíce a samostatné tvary zpomalovaly
 * posouvání i zoom; pořadí kreslení i vzhled jsou stejné, úsek pod kurzorem se dopočítá.
 */
export const RouteLines = memo(function RouteLines(props: {
  lines: readonly StyledRouteLine[];
  fontSize: number;
  hitWidth: number;
  listening: boolean;
  onClick: (ev: Konva.KonvaEventObject<MouseEvent>, id: Id) => void;
}) {
  const { lines, fontSize, hitWidth } = props;
  return (
    <Shape
      sceneFunc={(ctx) => {
        ctx.lineCap = 'round';
        ctx.font = `bold normal ${fontSize}px Arial`;
        ctx.textBaseline = 'alphabetic';
        const m = ctx.measureText('M');
        const middle = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
        for (const l of lines) {
          ctx.globalAlpha = l.opacity;
          ctx.strokeStyle = l.color;
          ctx.lineWidth = l.width;
          ctx.beginPath();
          ctx.moveTo(l.a.x, l.a.y);
          ctx.lineTo(l.b.x, l.b.y);
          ctx.stroke();
          if (!l.label) continue;
          ctx.globalAlpha = 1;
          ctx.fillStyle = l.label.color;
          // posun počátku jako u Konva.Text, jinak se písmo vyhladí trochu jinak
          ctx.save();
          ctx.translate((l.a.x + l.b.x) / 2, (l.a.y + l.b.y) / 2);
          ctx.fillText(l.label.text, 0, middle + fontSize / 2);
          ctx.restore();
        }
      }}
      hitFunc={(ctx, shape) => {
        ctx.beginPath();
        for (const l of lines) {
          ctx.moveTo(l.a.x, l.a.y);
          ctx.lineTo(l.b.x, l.b.y);
        }
        ctx.strokeShape(shape);
      }}
      stroke="#000"
      lineCap="round"
      hitStrokeWidth={hitWidth}
      listening={props.listening}
      onClick={(ev) => {
        const at = ev.target.getRelativePointerPosition();
        const id = at && lineAt(lines, at, hitWidth / 2);
        if (id) props.onClick(ev, id);
      }}
      data-testid="route-edge"
    />
  );
});

/** Uzly tras jedním tvarem; tažením se posouvá jen uzel pod kurzorem. */
export const RouteNodes = memo(function RouteNodes(props: {
  nodes: readonly RouteNode[];
  selectedId: Id | null;
  color: string;
  radius: number;
  strokeWidth: number;
  listening: boolean;
  draggable: boolean;
  onClick: (ev: Konva.KonvaEventObject<MouseEvent>, id: Id) => void;
  onDrag: (id: Id, ev: Konva.KonvaEventObject<DragEvent>) => Point | null;
  onDragEnd: (id: Id, pos: Point) => void;
}) {
  const { nodes, radius, strokeWidth } = props;
  const [drag, setDrag] = useState<{ id: Id; pos: Point } | null>(null);
  const grabbed = useRef<RouteNode | null>(null);
  const dragged = useRef<{ id: Id; pos: Point } | null>(null);
  const reach = radius + strokeWidth / 2;
  const under = (ev: Konva.KonvaEventObject<MouseEvent>) => {
    const at = ev.target.getRelativePointerPosition();
    return at && nodeAt(nodes, at, reach);
  };
  return (
    <Shape
      sceneFunc={(ctx) => {
        ctx.strokeStyle = props.color;
        ctx.lineWidth = strokeWidth;
        for (const n of nodes) {
          const at = drag?.id === n.id ? drag.pos : n;
          // posun počátku jako u Konva.Circle, aby se okraj vyhladil stejně
          ctx.save();
          ctx.translate(at.x, at.y);
          ctx.beginPath();
          ctx.arc(0, 0, radius, 0, Math.PI * 2, false);
          ctx.closePath();
          ctx.fillStyle = props.selectedId === n.id ? props.color : '#fff';
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }}
      hitFunc={(ctx, shape) => {
        ctx.beginPath();
        for (const n of nodes) {
          ctx.moveTo(n.x + radius, n.y);
          ctx.arc(n.x, n.y, radius, 0, Math.PI * 2, false);
        }
        ctx.fillStrokeShape(shape);
      }}
      fill="#fff"
      stroke={props.color}
      strokeWidth={strokeWidth}
      listening={props.listening}
      draggable={props.draggable}
      onClick={(ev) => {
        const n = under(ev);
        if (n) props.onClick(ev, n.id);
      }}
      onMouseDown={(ev) => {
        grabbed.current = under(ev);
      }}
      onDragStart={(ev) => {
        dragged.current = null;
        const n = grabbed.current;
        if (!n || n.locked) ev.target.stopDrag();
      }}
      onDragMove={(ev) => {
        // hýbe se jen uzel, tvar se všemi uzly zůstává na místě
        ev.target.position({ x: 0, y: 0 });
        const n = grabbed.current;
        const pos = n && props.onDrag(n.id, ev);
        if (!pos) return;
        dragged.current = { id: n.id, pos };
        setDrag(dragged.current);
      }}
      onDragEnd={(ev) => {
        ev.target.position({ x: 0, y: 0 });
        const end = dragged.current;
        dragged.current = null;
        setDrag(null);
        if (end) props.onDragEnd(end.id, end.pos);
      }}
      data-testid="route-node"
      data-count={nodes.length}
    />
  );
});
