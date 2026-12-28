/** Počasí z otevřených dat ČHMÚ (CC BY 4.0): stanice a souhrn dne z naměřených hodnot. */
export interface WeatherStation {
  id: string;
  name: string;
  lon: number;
  lat: number;
}
type Row = Record<string, unknown>;
/** Tabulka ČHMÚ: názvy sloupců v `header`, řádky ve `values`. */
function rows(file: unknown): Row[] {
  const table = (file as { data?: { data?: { header?: unknown; values?: unknown } } })?.data?.data;
  if (typeof table?.header !== 'string' || !Array.isArray(table.values))
    throw Error('Neznámý formát dat ČHMÚ');
  const names = table.header.split(',');
  return table.values.map((v: unknown[]) => Object.fromEntries(names.map((n, i) => [n, v[i]])));
}

/** Stanice, které měří teplotu po 10 minutách, podle názvu. */
export function weatherStations(stations: unknown, elements: unknown): WeatherStation[] {
  const measured = new Set(
    rows(elements)
      .filter((r) => r['OBS_TYPE'] === '10M' && r['EG_EL_ABBREVIATION'] === 'T')
      .map((r) => r['WSI']),
  );
  return rows(stations)
    .filter((r) => measured.has(r['WSI']))
    .map((r) => ({
      id: String(r['WSI']),
      name: String(r['FULL_NAME']),
      lon: Number(r['GEOGR1']),
      lat: Number(r['GEOGR2']),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
}

/** Vzdálenost po povrchu Země, km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Stanice od nejbližší. */
export const nearestStations = (list: WeatherStation[], here: { lat: number; lon: number }) =>
  list.map((s) => ({ ...s, km: distanceKm(here, s) })).sort((a, b) => a.km - b.km);

/** Hodnoty null = stanice je neměří nebo jich je málo. */
export interface DayWeather {
  /** Místní hodiny, ze kterých souhrn je; null = celý den. */
  hours: { from: number; to: number } | null;
  minC: number | null;
  maxC: number | null;
  rainMm: number | null;
  sunH: number | null;
  gustMs: number | null;
}
export const WORK_HOURS = { from: 6, to: 18 };
const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Prague',
  dateStyle: 'short',
  timeStyle: 'short',
});
/** Podezřelé (1), nekvalitní (2) a chybějící (4) hodnoty se nepoužijí. */
const usable = (r: Row) =>
  typeof r['VAL'] === 'number' && ![1, 2, 4].includes(Number(r['QUALITY']));
const round = (n: number) => Math.round(n * 10) / 10;
const pick = (list: number[], f: (...n: number[]) => number) =>
  list.length ? round(f(...list)) : null;

/** Souhrn pracovní doby z desetiminutových hodnot; null = pro ten čas nic není. */
export function dayWeather(file: unknown, date: string): DayWeather | null {
  const found = new Map<string, number[]>();
  let last = -1;
  for (const r of rows(file)) {
    const [day, time] = local.format(new Date(String(r['DT']))).split(' ') as [string, string];
    const hour = Number(time.slice(0, 2));
    if (day !== date || hour < WORK_HOURS.from || hour >= WORK_HOURS.to || !usable(r)) continue;
    const key = String(r['ELEMENT']);
    found.set(key, [...(found.get(key) ?? []), r['VAL'] as number]);
    if (key === 'T') last = Math.max(last, hour);
  }
  if (last < 0) return null;
  const get = (key: string) => found.get(key) ?? [];
  const sum = (list: number[]) => round(list.reduce((a, b) => a + b, 0));
  const temps = [...get('T'), ...get('TMA'), ...get('TMI')];
  // součet srážek s dírami v měření by tvrdil, že pršelo méně
  const expected = get('T').length;
  const rain = get('SRA10M');
  return {
    hours: { from: WORK_HOURS.from, to: last + 1 },
    minC: pick(temps, Math.min),
    maxC: pick(temps, Math.max),
    rainMm: rain.length && rain.length >= expected * 0.95 ? sum(rain) : null,
    sunH: get('SSV10M').length ? round(get('SSV10M').reduce((a, b) => a + b, 0) / 3600) : null,
    gustMs: pick(get('Fmax'), Math.max),
  };
}

/** Celý den z měsíčního souboru denních hodnot. */
export function monthWeather(file: unknown, date: string): DayWeather | null {
  const values = new Map(
    rows(file)
      .filter((r) => String(r['DT']).startsWith(date) && usable(r))
      .map((r) => [String(r['ELEMENT']), r['VAL'] as number]),
  );
  const get = (key: string) => values.get(key) ?? null;
  if (get('TMA') === null && get('TMI') === null) return null;
  return {
    hours: null,
    minC: get('TMI'),
    maxC: get('TMA'),
    rainMm: get('SRA'),
    sunH: get('SSV'),
    gustMs: get('Fmax'),
  };
}
