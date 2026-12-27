import { type ComponentProps, useRef } from 'react';
import { Arrow as KonvaArrow, Line as KonvaLine, Rect as KonvaRect } from 'react-konva';

type Numbers = readonly number[];

/** Předchozí pole, dokud se nezmění jeho obsah. */
function useSame<T extends Numbers | undefined>(next: T): T {
  const last = useRef(next);
  const prev = last.current;
  if (
    prev !== next &&
    !(prev && next && prev.length === next.length && prev.every((n, i) => n === next[i]))
  )
    last.current = next;
  return last.current;
}

/** Seznam čísel jako prostý seznam (Konva bere body i jako typované pole). */
const list = (points: ComponentProps<typeof KonvaLine>['points']) =>
  points as readonly number[] | undefined;

/**
 * Tvary půdorysu, které nepřekreslí celé plátno, když se při pohybu myši nebo pohledu vytvoří
 * stejné body či čárkování znovu. Konva porovnává jen identitu pole.
 */
export function Line({ points, dash, ...rest }: ComponentProps<typeof KonvaLine>) {
  const p = useSame(list(points)) as number[] | undefined;
  const d = useSame(dash);
  return <KonvaLine {...rest} {...(p ? { points: p } : {})} {...(d ? { dash: d } : {})} />;
}

export function Rect({ dash, ...rest }: ComponentProps<typeof KonvaRect>) {
  const d = useSame(dash);
  return <KonvaRect {...rest} {...(d ? { dash: d } : {})} />;
}

export function Arrow({ points, dash, ...rest }: ComponentProps<typeof KonvaArrow>) {
  const p = useSame(list(points)) as number[];
  const d = useSame(dash);
  return <KonvaArrow {...rest} points={p} {...(d ? { dash: d } : {})} />;
}
