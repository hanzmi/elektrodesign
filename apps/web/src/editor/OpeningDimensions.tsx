import type { Id, Point, Project } from '@ed/core';
import { add, normalize, openingClearance, perpLeft, scale, sub } from '@ed/geometry';
import { Group, Text } from 'react-konva';
import { Line } from './planShapes';

export type ClearanceSide = 'before' | 'after';

/**
 * Kóty světlých odstupů otvoru od líc sousedních stěn. Klik na hodnotu otevře její úpravu.
 * Vykresluje se v souřadnicích podlaží; `px` převádí pixely obrazovky na mm.
 */
export function OpeningDimensions(props: {
  project: Project;
  openingId: Id;
  override: { wallId?: Id; offsetMm: number; widthMm: number } | null;
  px: (n: number) => number;
  onEdit: (side: ClearanceSide, at: Point, valueMm: number) => void;
}) {
  const { project, px } = props;
  const c = openingClearance(project, props.openingId, props.override);
  if (!c || c.wallLengthMm === 0) return null;
  const o = { ...project.openings[props.openingId]!, ...props.override };
  const w = project.walls[o.wallId]!;
  const a = project.wallNodes[w.startNode]!;
  const b = project.wallNodes[w.endNode]!;
  const u = normalize(sub(b, a));
  const n = perpLeft(u);
  const lineOff = w.thicknessMm / 2 + px(22);
  const along = (s: number, off: number): Point => add(add(a, scale(u, s)), scale(n, off));
  let angle = (Math.atan2(u.y, u.x) * 180) / Math.PI;
  if (angle > 90 || angle <= -90) angle += 180; // text vždy čitelně zleva doprava

  const spans: { side: ClearanceSide; from: number; to: number; value: number }[] = [
    { side: 'before', from: c.startFaceMm, to: o.offsetMm - o.widthMm / 2, value: c.beforeMm },
    { side: 'after', from: o.offsetMm + o.widthMm / 2, to: c.endFaceMm, value: c.afterMm },
  ];
  const color = '#d92d20';
  const tick = scale(add(u, n), px(4));

  return (
    <Group>
      {spans.map(({ side, from, to, value }) => {
        const p1 = along(from, lineOff);
        const p2 = along(to, lineOff);
        const mid = along((from + to) / 2, lineOff);
        const flat = (...ps: Point[]) => ps.flatMap((p) => [p.x, p.y]);
        return (
          <Group key={side}>
            {/* vynášecí čáry od líce stěny ke kótě */}
            {[from, to].map((s, i) => (
              <Line
                key={i}
                points={flat(along(s, w.thicknessMm / 2), along(s, lineOff + px(5)))}
                stroke={color}
                strokeWidth={px(0.75)}
                listening={false}
              />
            ))}
            <Line points={flat(p1, p2)} stroke={color} strokeWidth={px(1)} listening={false} />
            {[p1, p2].map((p, i) => (
              <Line
                key={`t${i}`}
                points={flat(sub(p, tick), add(p, tick))}
                stroke={color}
                strokeWidth={px(1.5)}
                listening={false}
              />
            ))}
            <Text
              name={`handle opening-dimension-${side}`}
              x={mid.x}
              y={mid.y}
              rotation={angle}
              width={px(90)}
              offsetX={px(45)}
              offsetY={px(17)}
              align="center"
              text={String(Math.round(value))}
              fontSize={px(13)}
              fontStyle="bold"
              fill={color}
              onMouseEnter={(e) => {
                const s = e.target.getStage();
                if (s) s.container().style.cursor = 'text';
              }}
              onMouseLeave={(e) => {
                const s = e.target.getStage();
                if (s) s.container().style.cursor = '';
              }}
              onClick={(e) => {
                e.cancelBubble = true;
                props.onEdit(side, mid, value);
              }}
            />
          </Group>
        );
      })}
    </Group>
  );
}
