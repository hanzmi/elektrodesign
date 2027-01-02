import {
  georefFrame,
  moveHouse,
  parseSurvey,
  perimeter,
  area,
  removeGeoref,
  setGeoPlace,
  setSurveyBoundary,
  surveyText,
} from '@ed/geometry';
import { setEnergy } from '@ed/services';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberField } from './fields';

const fmt = (n: number, digits = 1) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Hranice pozemku ze souřadnic lomových bodů a poloha domu na něm. */
export function PlotSurvey({ onDrawn }: { onDrawn: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const geo = p.georef;
  const current = useMemo(
    () => (geo && p.plot ? surveyText(p.plot.boundary.map(georefFrame(geo).toGrid)) : ''),
    [geo, p.plot?.boundary],
  );
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? current;
  const read = useMemo(() => parseSurvey(shown), [shown]);
  const ready = read.points.length > 2 && !read.bad.length;
  const azimuth = p.energy?.topAzimuthDeg;
  const place = p.site?.place;
  return (
    <section className="plot-form" data-testid="plot-survey">
      <h3>{t('plot.survey.title')}</h3>
      <label>
        {t('plot.survey.label')}
        <textarea
          data-testid="plot-survey-text"
          rows={8}
          spellCheck={false}
          value={shown}
          placeholder={'1 743120,50 1043210,33\n2 743090,12 1043214,80\n3 743088,40 1043236,05'}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p className="hint">{t('plot.survey.hint')}</p>
      <p role="status" data-testid="plot-survey-status">
        {read.bad.length > 0
          ? t('plot.survey.bad', { lines: read.bad.slice(0, 8).join(', ') })
          : ready
            ? t('plot.survey.read', {
                n: read.points.length,
                system: read.systems.map((s) => t('plot.survey.system.' + s)).join(' + '),
                m2: fmt(area(read.points)),
                m: fmt(perimeter(read.points)),
              })
            : t('plot.survey.few')}
      </p>
      <button
        className="primary"
        data-testid="plot-survey-draw"
        disabled={!ready}
        onClick={() => {
          dispatch(setSurveyBoundary({ points: read.points }));
          if (useProjectStore.getState().commandError) return;
          setText(null);
          onDrawn();
        }}
      >
        {t(geo && p.plot?.boundary.length ? 'plot.survey.redraw' : 'plot.survey.draw')}
      </button>
      {!geo && place && (
        <>
          <p className="hint">{t('plot.survey.placeHint')}</p>
          <button
            data-testid="plot-survey-place"
            onClick={() => {
              dispatch(setGeoPlace({ lat: place.lat, lon: place.lon }));
              if (!useProjectStore.getState().commandError) onDrawn();
            }}
          >
            {t('plot.survey.place')}
          </button>
        </>
      )}
      {geo && (
        <>
          <h4>{t('plot.survey.house')}</h4>
          <p className="hint">{t('plot.survey.houseHint')}</p>
          <NumberField
            label={t('plot.survey.azimuth')}
            testId="plot-azimuth"
            value={geo.topAzimuthDeg}
            min={0}
            max={360}
            onCommit={(topAzimuthDeg) => dispatch(moveHouse({ dxMm: 0, dyMm: 0, topAzimuthDeg }))}
          />
          {azimuth !== geo.topAzimuthDeg && (
            <>
              <p className="hint">
                {azimuth === undefined
                  ? t('plot.survey.noNorth')
                  : t('plot.survey.otherNorth', { deg: fmt(azimuth) })}
              </p>
              <button
                data-testid="plot-azimuth-share"
                onClick={() =>
                  dispatch(
                    setEnergy({
                      energy: { ...p.energy, topAzimuthDeg: geo.topAzimuthDeg },
                    }),
                  )
                }
              >
                {t('plot.survey.shareNorth')}
              </button>
            </>
          )}
          <button data-testid="plot-survey-forget" onClick={() => dispatch(removeGeoref({}))}>
            {t('plot.survey.forget')}
          </button>
          <p className="hint">{t('plot.survey.accuracy')}</p>
        </>
      )}
    </section>
  );
}
