import { removeSunPair, saveSunPair, setSitePlace } from '@ed/core';
import {
  type LocalTime,
  absoluteTime,
  localTime,
  type projectSun,
  shadowLengthMm,
} from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberInput } from '../ui/number-field';
import { useVisualState } from './visual-state';

const deg = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + '°';
/** Datum a hodina scény, poloha stavby a uložené porovnání dvou časů. */
export function SunPanel({ sun }: { sun: ReturnType<typeof projectSun> }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { utcMs, exposure, set } = useVisualState();
  const [note, setNote] = useState<'gap' | 'twice' | null>(null);
  const [first, setFirst] = useState<number | null>(null);
  const zone = sun.setup.timeZone;
  const change = (next: Partial<LocalTime>) => {
    const r = absoluteTime({ ...sun.local, ...next }, zone);
    if (!r) return;
    setNote(r.note);
    set({ utcMs: r.utcMs });
  };
  const [h, m] = sun.local.time.split(':').map(Number) as [number, number];
  const shadow = shadowLengthMm(2000, sun.elevationDeg);
  const text = (ms: number) => {
    const { date, time } = localTime(ms, zone);
    const [y, mo, d] = date.split('-').map(Number);
    return `${d}. ${mo}. ${y} ${time}`;
  };
  return (
    <details open className="visual-card" data-testid="sun-panel">
      <summary>{t('visual.sun.title')}</summary>
      <div className="row">
        <label>
          {t('visual.sun.date')}{' '}
          <input
            type="date"
            data-testid="sun-date"
            value={sun.local.date}
            onChange={(e) => e.target.value && change({ date: e.target.value })}
          />
        </label>
        <label>
          {t('visual.sun.time')}{' '}
          <input
            type="time"
            data-testid="sun-time"
            value={sun.local.time}
            onChange={(e) => e.target.value && change({ time: e.target.value })}
          />
        </label>
      </div>
      <input
        type="range"
        data-testid="sun-slider"
        aria-label={t('visual.sun.slider')}
        aria-valuetext={sun.local.time}
        min={0}
        max={1435}
        step={5}
        value={h * 60 + m}
        onChange={(e) => {
          const v = Number(e.target.value);
          const two = (x: number) => String(x).padStart(2, '0');
          change({ time: `${two(Math.floor(v / 60))}:${two(v % 60)}` });
        }}
      />
      <p data-testid="sun-result" data-azimuth={sun.azimuthDeg} data-elevation={sun.elevationDeg}>
        {sun.up && shadow !== null
          ? t('visual.sun.up', {
              az: deg(sun.azimuthDeg),
              el: deg(sun.elevationDeg),
              shadow: (shadow / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 2 }),
            })
          : t('visual.sun.night', { el: deg(sun.elevationDeg) })}{' '}
        {t('visual.sun.zone', {
          zone,
          offset: (sun.utcOffsetMin >= 0 ? '+' : '−') + Math.abs(sun.utcOffsetMin) / 60,
        })}
      </p>
      {note && <p role="status">{t(`visual.sun.${note}`)}</p>}
      {sun.setup.sample.length > 0 && (
        <p role="status" data-testid="sun-sample">
          {t('visual.sun.sample', {
            list: sun.setup.sample.map((x) => t(`visual.sun.missing.${x}`)).join(', '),
          })}
        </p>
      )}
      <details>
        <summary data-testid="sun-place">{t('visual.sun.place')}</summary>
        <div className="row">
          {(
            [
              ['latitude', -66, 66],
              ['longitude', -180, 180],
              ['topAzimuthDeg', 0, 360],
            ] as const
          ).map(([k, min, max]) => (
            <NumberInput
              key={k}
              label={t(`visual.sun.${k}`)}
              testId={`sun-${k}`}
              min={min}
              max={max}
              value={p.energy?.[k] ?? null}
              onCommit={(v) => dispatch(setSitePlace({ [k]: v }))}
            />
          ))}
          <label>
            {t('visual.sun.timeZone')}{' '}
            <input
              data-testid="sun-timeZone"
              key={p.energy?.timeZone ?? ''}
              defaultValue={p.energy?.timeZone ?? ''}
              placeholder="Europe/Prague"
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== (p.energy?.timeZone ?? ''))
                  dispatch(setSitePlace({ timeZone: v || null }));
              }}
            />
          </label>
        </div>
        <p>{t('visual.sun.local')}</p>
      </details>
      <div className="row">
        <button data-testid="sun-mark" onClick={() => setFirst(utcMs)}>
          {t('visual.sun.mark')}
        </button>
        <button
          data-testid="sun-save-pair"
          disabled={first === null || first === utcMs}
          onClick={() => {
            if (first === null) return;
            dispatch(
              saveSunPair({
                id: crypto.randomUUID(),
                name: `${text(first)} a ${text(utcMs)}`,
                a: new Date(first).toISOString(),
                b: new Date(utcMs).toISOString(),
                exposure,
              }),
            );
            setFirst(null);
          }}
        >
          {t('visual.sun.savePair')}
        </button>
      </div>
      {first !== null && <p>{t('visual.sun.marked', { time: text(first) })}</p>}
      <ul>
        {(p.visual?.sunPairs ?? []).map((x) => (
          <li key={x.id} data-testid="sun-pair">
            {(['a', 'b'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={utcMs === Date.parse(x[k])}
                // stejná expozice, jinak by porovnání zkreslil jas obrazu
                onClick={() => set({ utcMs: Date.parse(x[k]), exposure: x.exposure })}
              >
                {text(Date.parse(x[k]))}
              </button>
            ))}
            <button
              aria-label={t('visual.remove', { name: x.name })}
              onClick={() => dispatch(removeSunPair({ id: x.id }))}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <small>{t('visual.sun.note')}</small>
    </details>
  );
}
