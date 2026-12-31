import type { HeatSettings, Id, RadiatorSettings, RadiatorType } from '@ed/core';
import { type RoomLoss, proposeRadiators, radiatorReport, saveUnit, setHeat } from '@ed/services';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { EditTable } from './EditTable';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { compact, fmt } from './heatText';

/** Uložení zařízení se změněným typem radiátoru. */
function withType(
  p: ReturnType<typeof useProjectStore.getState>['project'],
  id: Id,
  type: string | null,
) {
  const { floorId, x, y, kind, name } = p.units[id]!;
  return saveUnit({ id, floorId, x, y, kind, name, radiator: type });
}

/** Radiátory: typy z katalogu výrobce, výkon při teplotách soustavy a pokrytí ztráty místností. */
export function RadiatorPanel(props: {
  losses: RoomLoss[];
  roomName: (id: Id) => string;
  onUnit: (id: Id) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch, batch } = useProjectStore();
  const { losses, roomName } = props;
  const { report, proposal } = useMemo(
    () => ({ report: radiatorReport(p, losses), proposal: proposeRadiators(p, losses) }),
    [p, losses],
  );
  const set = p.heat?.radiators ?? {};
  const types = set.types ?? [];
  const command = (c: { [K in keyof RadiatorSettings]?: RadiatorSettings[K] | null }) => {
    const radiators = compact<RadiatorSettings>({ ...set, ...c });
    const heat: HeatSettings = { ...p.heat, radiators };
    if (!Object.keys(radiators).length) delete heat.radiators;
    return setHeat({ heat });
  };
  const saveTypes = (next: RadiatorType[]) => {
    const edit = command({ types: next.length ? next : null });
    // přejmenovaný typ zůstane u radiátorů, které ho mají
    const renamed =
      next.length === types.length
        ? types.flatMap((x, i) => (x.name === next[i]!.name ? [] : [[x.name, next[i]!.name]]))
        : [];
    const units = Object.values(p.units).flatMap((u) => {
      const to = !u.locked && renamed.find(([from]) => from === u.radiator)?.[1];
      return to ? [withType(p, u.id, to)] : [];
    });
    if (units.length) batch([edit, ...units], t('radiators.typesTitle'));
    else dispatch(edit);
  };
  return (
    <div className="radiators">
      <p className="hint">{t('radiators.hint')}</p>
      <div className="heat-fields">
        {(['supplyC', 'returnC', 'ratedSupplyC', 'ratedReturnC', 'ratedRoomC'] as const).map(
          (key) => (
            <OptionalNumberField
              key={key}
              label={t(`radiators.field.${key}`)}
              testId={`radiators-${key}`}
              value={set[key] ?? null}
              onCommit={(v) => dispatch(command({ [key]: v }))}
            />
          ),
        )}
        <TextField
          label={t('heat.outputSource')}
          testId="radiators-source"
          value={set.source ?? ''}
          onCommit={(v) => dispatch(command({ source: v.trim() || null }))}
        />
      </div>
      <h4>{t('radiators.typesTitle')}</h4>
      <EditTable<RadiatorType>
        testId="radiator-types"
        rows={types}
        columns={[
          { key: 'name', label: t('radiators.type'), text: true },
          { key: 'watts', label: t('radiators.rated') },
          { key: 'exponent', label: t('radiators.exponent') },
        ]}
        addLabel={t('radiators.addType')}
        onChange={saveTypes}
      />

      <h4>{t('radiators.inDrawing')}</h4>
      {!report.rows.length && <p>{t('radiators.none')}</p>}
      {report.rows.length > 0 && (
        <>
          <table className="ui-table" data-testid="radiators-rows">
            <thead>
              <tr>
                <th>{t('services.kind.radiator')}</th>
                <th>{t('heat.room')}</th>
                <th>{t('radiators.type')}</th>
                <th>{t('radiators.output')}</th>
                <th>{t('radiators.load')}</th>
                <th>{t('radiators.flow')}</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => {
                const u = p.units[r.unitId]!;
                const name = u.name || t('services.kind.radiator');
                const names = types.map((x) => x.name);
                return (
                  <tr key={r.unitId} data-testid="radiator-row">
                    <td>
                      <button className="linklike" onClick={() => props.onUnit(r.unitId)}>
                        {name}
                      </button>
                      {r.issue && (
                        <div className="error" data-testid={`radiator-${r.issue}`}>
                          {t(`radiators.issue.${r.issue}`)}
                        </div>
                      )}
                    </td>
                    <td>{r.roomId ? roomName(r.roomId) : '—'}</td>
                    <td className="wide">
                      {u.locked ? (
                        `${r.type ?? '—'} · ${t('services.locked')}`
                      ) : (
                        <SelectField
                          label=""
                          ariaLabel={`${t('radiators.type')} ${name}`}
                          value={r.type ?? ''}
                          options={[
                            ['', '—'],
                            ...[
                              ...names,
                              ...(r.type && !names.includes(r.type) ? [r.type] : []),
                            ].map((x) => [x, x] as [string, string]),
                          ]}
                          onChange={(v) => dispatch(withType(p, r.unitId, v || null))}
                        />
                      )}
                    </td>
                    <td>{fmt(r.outputW)}</td>
                    <td>{fmt(r.loadW)}</td>
                    <td>{fmt(r.flowLMin, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p>
            <Action
              kind="primary"
              data-testid="radiators-propose"
              disabled={!proposal.length}
              onClick={() =>
                batch(
                  proposal.map((x) => withType(p, x.id, x.radiator)),
                  t('radiators.proposeStep'),
                )
              }
            >
              {t('radiators.propose', { n: proposal.length })}
            </Action>
          </p>
        </>
      )}

      {report.rows.length > 0 && (
        <>
          <h4>{t('radiators.rooms')}</h4>
          <table className="ui-table" data-testid="radiators-rooms">
            <thead>
              <tr>
                <th>{t('heat.room')}</th>
                <th>{t('radiators.need')}</th>
                <th>{t('radiators.floor')}</th>
                <th>{t('radiators.radiators')}</th>
                <th>{t('radiators.spare')}</th>
              </tr>
            </thead>
            <tbody>
              {report.rooms.map((r) => (
                <tr key={r.roomId}>
                  <td>{roomName(r.roomId)}</td>
                  <td>{fmt(r.needW)}</td>
                  <td>{fmt(r.floorW)}</td>
                  <td>{fmt(r.radiatorW)}</td>
                  <td className={(r.spareW ?? 0) < 0 ? 'error' : ''}>
                    {fmt(r.spareW)}
                    {(r.spareW ?? 0) < 0 && ` · ${t('radiators.short')}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="hint">{t('radiators.scope')}</p>
    </div>
  );
}
