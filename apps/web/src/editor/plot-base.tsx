import type { Georef } from '@ed/core';
import { georefFrame, georefTiles, tileZoom } from '@ed/geometry';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CUZK_TERMS, MAP_ZOOM, tileUrl } from '../cuzk';
import { type View, toWorld } from './view';

export const BASES = ['none', 'osm', 'map', 'photo'] as const;
export type Base = (typeof BASES)[number];
/** Dlaždice OpenStreetMap; podmínky a uvedení zdroje jsou v docs/LICENSES.md. */
const osmUrl = (zoom: number, row: number, col: number) =>
  `https://tile.openstreetmap.org/${zoom}/${col}/${row}.png`;

/** Online mapa pod situací, natočená a zvětšená podle výkresu. */
export function PlotBase({
  geo,
  base,
  view,
  width,
  height,
}: {
  geo: Georef;
  base: Exclude<Base, 'none'>;
  view: View;
  width: number;
  height: number;
}) {
  const { t } = useTranslation();
  const tiles = useMemo(() => {
    const corners = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ].map((q) => toWorld(view, q));
    const { lat } = georefFrame(geo).toGeo(toWorld(view, { x: width / 2, y: height / 2 }));
    return georefTiles(geo, corners, tileZoom(lat, view.scale, MAP_ZOOM.min, MAP_ZOOM.max));
  }, [geo, view.x, view.y, view.scale, width, height]);
  const s = view.scale;
  return (
    <>
      <div className="plot-base" data-testid="plot-base" aria-hidden>
        {tiles.map(({ zoom, row, col, matrix: [a, b, c, d, e, f] }) => {
          const src = base === 'osm' ? osmUrl(zoom, row, col) : tileUrl(base, zoom, row, col);
          return (
            <img
              key={src}
              src={src}
              alt=""
              draggable={false}
              // OpenStreetMap vyžaduje adresu aplikace, ČÚZK ji nepotřebuje
              referrerPolicy={base === 'osm' ? 'strict-origin-when-cross-origin' : 'no-referrer'}
              style={{
                transform: `matrix(${a * s},${b * s},${c * s},${d * s},${e * s + view.x},${f * s + view.y})`,
              }}
              onError={(ev) => (ev.currentTarget.style.visibility = 'hidden')}
            />
          );
        })}
      </div>
      <small className="plot-base-source" data-testid="plot-base-source">
        {base === 'osm' ? (
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            {t('plot.online.osmSource')}
          </a>
        ) : (
          <a href={CUZK_TERMS} target="_blank" rel="noreferrer">
            {t('plot.online.cuzkSource')}
          </a>
        )}
      </small>
    </>
  );
}
