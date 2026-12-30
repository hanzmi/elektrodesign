import type { Assembly, Point } from '@ed/core';
import { type Pose, alongOf } from '@ed/geometry';
import { Text } from 'react-konva';
import { LABEL_NARROW, type LabelPlace, placeLabel } from './label-layout';
import { LABEL_MM } from './symbol-size';

/** Popisek ve výkresu: jeden řádek od daného bodu, vodorovně nebo svisle. */
export function PlanLabel(props: {
  text: string;
  place: LabelPlace;
  color: string;
  /** Poloha prvku, když popisek neleží v jeho skupině. */
  origin?: Point;
  testId?: string;
}) {
  const { place: p, origin } = props;
  // dost široké pro každý popisek; zarovnání určí konec u značky
  const width = p.fontSize * 60;
  return (
    <Text
      x={(origin?.x ?? 0) + p.x}
      y={(origin?.y ?? 0) + p.y}
      width={width}
      height={p.fontSize}
      offsetX={p.anchor === 'start' ? 0 : p.anchor === 'end' ? width : width / 2}
      offsetY={p.fontSize / 2}
      align={p.anchor === 'start' ? 'left' : p.anchor === 'end' ? 'right' : 'center'}
      verticalAlign="middle"
      wrap="none"
      rotation={p.angle}
      scaleX={LABEL_NARROW}
      text={props.text}
      fontSize={p.fontSize}
      fill={props.color}
      // světlý obrys: popisek je čitelný i přes čáru kabelu
      stroke="rgba(255,255,255,0.85)"
      strokeWidth={p.fontSize * 0.25}
      lineJoin="round"
      fillAfterStrokeEnabled
      listening={false}
      data-testid={props.testId}
    />
  );
}

/** Popisek rámečku na jeho konci, aby nezakryl popisky členů. */
export function frameLabelPlace(
  a: Assembly,
  base: Pose,
  size: { halfAlong: number; depth: number; pad: number },
  px: (n: number) => number,
): LabelPlace {
  const rad = (base.rotationDeg * Math.PI) / 180;
  const facing = { x: Math.cos(rad), y: Math.sin(rad) };
  const fontSize = Math.max(px(11), LABEL_MM);
  const gap = size.pad + Math.max(px(3), size.pad * 0.5);
  if (a.orientation === 'vertical') {
    const k = size.depth + gap;
    return placeLabel({ x: facing.x * k, y: facing.y * k }, facing, fontSize);
  }
  const along = alongOf(base.rotationDeg);
  const k = size.halfAlong + gap;
  const from = {
    x: along.x * k + facing.x * size.depth * 0.5,
    y: along.y * k + facing.y * size.depth * 0.5,
  };
  return placeLabel(from, along, fontSize);
}
