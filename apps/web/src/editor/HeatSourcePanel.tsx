import type { HeatSettings, HeatSourceSettings } from '@ed/core';
import { type RoomLoss, heatSource, setHeat } from '@ed/services';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { EditTable } from './EditTable';
import { OptionalNumberField, TextField } from './fields';
import { compact, fmt } from './heatText';

type Point = NonNullable<HeatSourceSettings['points']>[number];
type NumberKey = Exclude<keyof HeatSourceSettings, 'points' | 'source'>;
const YEAR: readonly NumberKey[] = ['seasonDays', 'seasonMeanC', 'correction', 'seasonFactor'];
const WATER: readonly NumberKey[] = ['waterLitres', 'hotC', 'coldC', 'tankL'];
const BUFFER: readonly NumberKey[] = ['bufferL', 'bufferK'];

/** Zdroj tepla: výkon proti ztrátě, bivalence, roční potřeba, zásobník a akumulace. */
export function HeatSourcePanel({ losses }: { losses: RoomLoss[] }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const r = useMemo(() => heatSource(p, losses), [p, losses]);
  const set = p.heat?.source ?? {};
  const save = (c: { [K in keyof HeatSourceSettings]?: HeatSourceSettings[K] | null }) => {
    const source = compact<HeatSourceSettings>({ ...set, ...c });
    const heat: HeatSettings = { ...p.heat, source };
    if (!Object.keys(source).length) delete heat.source;
    dispatch(setHeat({ heat }));
  };
  const fields = (keys: readonly NumberKey[]) => (
    <div className="heat-fields">
      {keys.map((key) => (
        <OptionalNumberField
          key={key}
          label={t(`heatSource.field.${key}`)}
          testId={`source-${key}`}
          value={set[key] ?? null}
          onCommit={(v) => save({ [key]: v })}
        />
      ))}
    </div>
  );
  const row = (key: string, value: number | null, unit: string, digits = 1, note = '') => (
    <tr>
      <td>{t(`heatSource.result.${key}`)}</td>
      <td data-testid={`source-${key}`}>
        {value === null ? '—' : `${fmt(value, digits)} ${unit}`}
        {note && ` · ${note}`}
      </td>
    </tr>
  );
  return (
    <div className="heat-source">
      <p className="hint">{t('heatSource.hint')}</p>
      <h4>{t('heatSource.power')}</h4>
      <EditTable<Point>
        testId="source-points"
        rows={set.points ?? []}
        columns={[
          { key: 'outdoorC', label: t('heatSource.outdoor') },
          { key: 'kw', label: t('heatSource.kw') },
        ]}
        addLabel={t('heatSource.addPoint')}
        onChange={(points) =>
          save({
            points: points.length ? [...points].sort((a, b) => a.outdoorC - b.outdoorC) : null,
          })
        }
      />
      <div className="heat-fields">
        <OptionalNumberField
          label={t('heatSource.field.backupKw')}
          testId="source-backupKw"
          value={set.backupKw ?? null}
          onCommit={(backupKw) => save({ backupKw })}
        />
        <TextField
          label={t('pipeSizing.source')}
          testId="source-source"
          value={set.source ?? ''}
          onCommit={(v) => save({ source: v.trim() || null })}
        />
      </div>
      <h4>{t('heatSource.year')}</h4>
      {fields(YEAR)}
      <h4>{t('heatSource.water')}</h4>
      {fields(WATER)}
      <h4>{t('heatSource.buffer')}</h4>
      {fields(BUFFER)}

      <h4>{t('heatSource.results')}</h4>
      {r.missing.length > 0 && (
        <ul data-testid="source-missing">
          {r.missing.map((x) => (
            <li key={x}>{t(`heatSource.missing.${x}`)}</li>
          ))}
        </ul>
      )}
      <table className="ui-table" data-testid="source-results">
        <tbody>
          {row('load', r.loadKw, 'kW', 2)}
          {row('capacity', r.capacityKw, 'kW', 2)}
          {row(
            'short',
            r.shortKw,
            'kW',
            2,
            r.backupOk === null
              ? ''
              : t(r.backupOk ? 'heatSource.backupOk' : 'heatSource.backupLow'),
          )}
          {row(
            'bivalence',
            r.bivalenceC,
            '°C',
            1,
            r.shortKw === 0 ? t('heatSource.noBivalence') : '',
          )}
          {row('heating', r.heatingKwh, 'kWh', 0)}
          {row('hotWater', r.waterKwh, 'kWh', 0)}
          {row('input', r.inputKwh, 'kWh', 0)}
          {row('tank', r.tankHours, 'h')}
          {row('bufferTime', r.bufferHours, 'h', 2)}
        </tbody>
      </table>
      <p className="hint">{t('heatSource.scope')}</p>
    </div>
  );
}
