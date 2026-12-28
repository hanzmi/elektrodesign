import type { GeoPoint } from '@ed/geometry';

/** Mapy a hledání adres ČÚZK. Podmínky a uvedení zdroje jsou v docs/LICENSES.md. */
const HOST = 'https://ags.cuzk.gov.cz';
export const CUZK_TERMS =
  'https://www.cuzk.gov.cz/Predpisy/Podminky-poskytovani-prostor-dat-a-sitovych-sluzeb/Podminky-poskytovani-sitovych-sluzeb-CUZK.aspx';
export const MAP_LAYERS = { map: 'ZTM_WM', photo: 'ORTOFOTO_WM' } as const;
export type MapLayer = keyof typeof MAP_LAYERS;
export const MAP_ZOOM = { min: 7, max: 19 };
/** Výřez, který mapy ČÚZK pokrývají. */
const AREA = { lat: [48.5, 51.1], lon: [12, 18.95] } as const;
export const inMap = (p: GeoPoint) =>
  p.lat >= AREA.lat[0] && p.lat <= AREA.lat[1] && p.lon >= AREA.lon[0] && p.lon <= AREA.lon[1];
export const intoMap = <T extends GeoPoint>(p: T): T => ({
  ...p,
  lat: Math.min(AREA.lat[1], Math.max(AREA.lat[0], p.lat)),
  lon: Math.min(AREA.lon[1], Math.max(AREA.lon[0], p.lon)),
});
export const tileUrl = (layer: MapLayer, zoom: number, row: number, col: number) =>
  `${HOST}/arcgis1/rest/services/${MAP_LAYERS[layer]}/MapServer/tile/${zoom}/${row}/${col}`;

export interface FoundAddress extends GeoPoint {
  address: string;
}
/** Najde adresu v RÚIAN. Hledaný text se posílá ČÚZK, proto jen na pokyn uživatele. */
export async function findAddress(query: string): Promise<FoundAddress[]> {
  const params = new URLSearchParams({
    SingleLine: query,
    outSR: '4326',
    maxLocations: '6',
    f: 'json',
  });
  const res = await fetch(
    `${HOST}/arcgis/rest/services/RUIAN/Vyhledavaci_sluzba_nad_daty_RUIAN/MapServer/exts/GeocodeSOE/findAddressCandidates?${params}`,
    { signal: AbortSignal.timeout(15_000), referrerPolicy: 'no-referrer', credentials: 'omit' },
  );
  const body = (await res.json()) as {
    candidates?: { address?: unknown; location?: { x?: unknown; y?: unknown } }[];
  };
  // ArcGIS vrací chybu i se stavem 200
  if (!res.ok || !Array.isArray(body.candidates)) throw Error('cuzk');
  return body.candidates
    .map((c) => ({
      address: String(c.address ?? ''),
      lat: Number(c.location?.y),
      lon: Number(c.location?.x),
    }))
    .filter((c) => c.address && inMap(c));
}
