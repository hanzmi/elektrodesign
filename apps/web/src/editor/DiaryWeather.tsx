import { type WeatherStation, nearestStations, setWeatherStation } from '@ed/core';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { loadStations, loadWeather, manualWeather, withWeather } from '../weather';
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { Choice } from './diaryRows';

/** Naměřené počasí z nejbližší stanice ČHMÚ. Ruční zápis zůstane a výpadek nic neblokuje. */
export function DiaryWeather({
  date,
  auto,
  onChange,
}: {
  date: string;
  /** Doplnit samo při otevření; u hotového zápisu jen tlačítkem. */
  auto: boolean;
  onChange: (change: (old: string) => string) => void;
}) {
  const { t } = useTranslation();
  const chosen = useProjectStore((s) => s.project.site?.weatherStation);
  const place = useProjectStore((s) => s.project.site?.place);
  const [near, setNear] = useState<WeatherStation | null>(null);
  const station = chosen ?? (place ? near : null);
  const [state, setState] = useState<'idle' | 'busy' | 'none' | 'error' | 'noPlace'>('idle');
  const [list, setList] = useState<(WeatherStation & { km?: number })[] | null>(null);
  const run = useRef(0);
  const first = useRef(true);
  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  });

  const fill = useRef(async (id: string, name: string, day: string) => {
    const mine = ++run.current;
    setState('busy');
    try {
      const w = await loadWeather(id, day);
      if (mine !== run.current) return;
      // údaje jiného dne nesmí v zápisu zůstat, ani když pro nový den nic není
      change.current((old) => (w ? withWeather(old, name, w, t) : manualWeather(old)));
      setState(w ? 'idle' : 'none');
    } catch {
      if (mine !== run.current) return;
      change.current(manualWeather);
      setState('error');
    }
  });
  // bez vybrané stanice se bere nejbližší k místu stavby, do projektu se neukládá
  const waiting = !chosen && !!place && !near;
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    loadStations().then(
      (all) => live && setNear(nearestStations(all, place)[0] ?? null),
      () => live && setState('error'),
    );
    return () => {
      live = false;
    };
  }, [waiting, place]);
  const id = station?.id;
  const name = station?.name;
  useEffect(() => {
    if (waiting) return;
    const opened = first.current;
    first.current = false;
    if (!id || !name || !/^\d{4}-\d\d-\d\d$/.test(date) || date > today()) return;
    if (opened && !auto) return;
    void fill.current(id, name, date);
    return () => {
      run.current++;
      first.current = opened;
    };
  }, [waiting, id, name, date, auto]);

  async function choose() {
    setState('busy');
    try {
      const all = await loadStations();
      setList(place ? nearestStations(all, place) : all);
      setState('idle');
    } catch {
      setState('error');
    }
  }
  const nearest = () =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const here = { lat: coords.latitude, lon: coords.longitude };
        setState('idle');
        setList((old) => old && nearestStations(old, here));
      },
      () => setState('noPlace'),
      { timeout: 10_000, maximumAge: 600_000 },
    );
  return (
    <div className="diary-weather">
      {station && !list ? (
        <div className="diary-quick">
          <button
            type="button"
            disabled={state === 'busy' || date > today()}
            onClick={() => void fill.current(station.id, station.name, date)}
          >
            {t('weather.load', { name: station.name })}
          </button>
          <button type="button" disabled={state === 'busy'} onClick={() => void choose()}>
            {t('weather.other')}
          </button>
        </div>
      ) : list ? (
        <div className="diary-line">
          <Choice<string>
            label={t('weather.station')}
            value=""
            options={[
              ['', t('weather.pick')],
              ...list.map(
                (s) =>
                  [s.id, s.name + (s.km === undefined ? '' : ` · ${Math.round(s.km)} km`)] as const,
              ),
            ]}
            onChange={(v) => {
              const s = list.find((x) => x.id === v);
              if (!s || attempt(setWeatherStation({ station: { id: s.id, name: s.name } }))) return;
              setList(null);
              if (s.id === station?.id) void fill.current(s.id, s.name, date);
            }}
          />
          <button type="button" onClick={nearest}>
            {t('weather.nearest')}
          </button>
        </div>
      ) : (
        <button type="button" disabled={state === 'busy'} onClick={() => void choose()}>
          {t('weather.set')}
        </button>
      )}
      <small role="status">
        {state === 'idle' ? t('weather.source') : t(`weather.state.${state}`)}
      </small>
    </div>
  );
}
