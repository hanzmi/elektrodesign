import {
  type DayWeather,
  type WeatherStation,
  dayWeather,
  monthWeather,
  weatherStations,
} from '@ed/core';
import type { TFunction } from 'i18next';

/** null = ČHMÚ soubor nemá; výpadek vyhodí chybu. */
async function load(path: string): Promise<unknown> {
  const res = await fetch('/api/weather/' + path);
  if (res.status === 404 && res.headers.get('content-type')?.includes('json')) return null;
  if (!res.ok) throw Error('weather');
  return res.json();
}
let stations: Promise<WeatherStation[]> | null = null;
export function loadStations(): Promise<WeatherStation[]> {
  stations ??= Promise.all([load('stations'), load('elements')]).then(([a, b]) =>
    weatherStations(a, b),
  );
  // po výpadku se zkusí znovu
  stations.catch(() => (stations = null));
  return stations;
}
export async function loadWeather(station: string, date: string): Promise<DayWeather | null> {
  const key = date.replace(/-/g, '');
  const day = await load(`day/${station}/${key}`);
  const found = day ? dayWeather(day, date) : null;
  if (found) return found;
  const month = await load(`month/${station}/${key.slice(0, 6)}`);
  return month ? monthWeather(month, date) : null;
}

const SOURCE = 'ČHMÚ ';
/** Ručně zapsaná část bez údajů ČHMÚ. */
export const manualWeather = (text: string) =>
  text.startsWith(SOURCE) ? '' : text.split(` · ${SOURCE}`)[0]!;
export function withWeather(text: string, station: string, w: DayWeather, t: TFunction) {
  const n = (v: number) => v.toLocaleString('cs-CZ');
  const measured = [
    w.minC !== null && w.maxC !== null && `${n(w.minC)} až ${n(w.maxC)} °C`,
    w.rainMm !== null && t('weather.rain', { n: n(w.rainMm) }),
    w.sunH !== null && t('weather.sun', { n: n(w.sunH) }),
    w.gustMs !== null && t('weather.gust', { n: n(w.gustMs) }),
  ].filter(Boolean);
  const when = w.hours ? `${w.hours.from}–${w.hours.to} h` : t('weather.wholeDay');
  const auto = `${SOURCE}${station}, ${when}: ${measured.join(', ')}`;
  return [manualWeather(text), auto].filter(Boolean).join(' · ');
}
