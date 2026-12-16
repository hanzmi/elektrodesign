import type { CatalogItem } from '@ed/catalog';
import { symbolOf, symbolShapes } from '@ed/electrical';
import { memo } from 'react';

/** Šířka znaku vůči výšce písma (odhad pro obrys nápisu). */
const CHAR = 0.6;

/**
 * Náhled značky v katalogu: stejná geometrie jako ve výkresu, stěna dole a značka míří nahoru do
 * místnosti. SVG místo plátna, aby byl seznam s desítkami položek rychlý a ostrý.
 */
export const CatalogSymbol = memo(function CatalogSymbol({ item }: { item: CatalogItem }) {
  const id = symbolOf(item);
  if (!id) return null;
  const onWall = item.mounting === 'wall';
  // −90°: od stěny nahoru
  const at = ([x, y]: readonly [number, number]): [number, number] => [y, -x];
  let minX = -1.3;
  let maxX = 1.3;
  let minY = onWall ? -2.6 : -1.3;
  let maxY = onWall ? 0 : 1.3;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };
  const marks = symbolShapes(id, 2.6, !onWall).map((s, i) => {
    const paint = (fill: boolean, stroke: boolean) => ({
      fill: fill ? 'currentColor' : 'none',
      stroke: stroke ? 'currentColor' : 'none',
    });
    switch (s.kind) {
      case 'line': {
        const pts = s.pts.map(at);
        pts.forEach(([x, y]) => grow(x, y));
        const points = pts.map((p) => p.join(',')).join(' ');
        return s.closed ? (
          <polygon key={i} points={points} {...paint(!!s.fill, true)} />
        ) : (
          <polyline key={i} points={points} {...paint(false, true)} />
        );
      }
      case 'circle': {
        const [x, y] = at([s.x, s.y]);
        grow(x - s.r, y - s.r);
        grow(x + s.r, y + s.r);
        return <circle key={i} cx={x} cy={y} r={s.r} {...paint(!!s.fill, !!s.stroke)} />;
      }
      case 'rect': {
        const [x, y] = at([s.x + s.w, s.y]);
        grow(x, y);
        grow(x + s.h, y + s.w);
        return (
          <rect key={i} x={x} y={y} width={s.h} height={s.w} {...paint(!!s.fill, !!s.stroke)} />
        );
      }
      case 'text': {
        const [x, y] = at([s.x, s.y]);
        const half = (s.text.length * s.size * CHAR) / 2;
        grow(x - half, y - s.size / 2);
        grow(x + half, y + s.size / 2);
        return (
          <text
            key={i}
            x={x}
            y={y}
            fontSize={s.size}
            textAnchor="middle"
            dominantBaseline="central"
            fill="currentColor"
            stroke="none"
          >
            {s.text}
          </text>
        );
      }
    }
  });
  const wall = onWall ? 0.5 : 0;
  const size = Math.max(maxX - minX, maxY + wall - minY) + 0.3;
  const x0 = (minX + maxX) / 2 - size / 2;
  const y0 = (minY + maxY + wall) / 2 - size / 2;
  return (
    <svg
      viewBox={`${x0} ${y0} ${size} ${size}`}
      className="catalog-symbol"
      strokeWidth={size * 0.035}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {onWall && (
        <rect
          x={x0}
          y={0}
          width={size}
          height={wall}
          className="catalog-symbol-wall"
          stroke="none"
        />
      )}
      {marks}
    </svg>
  );
});
