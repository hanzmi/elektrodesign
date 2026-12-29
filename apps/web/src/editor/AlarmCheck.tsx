import type { Id } from '@ed/core';
import { setRuleOverride } from '@ed/electrical';
import { type AlarmOpening, alarmOpenings, setAlarmUnit } from '@ed/lowvoltage';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { alarmPowerFor, alarmParameters } from '../alarmPower';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { OptionalNumberField } from './fields';
import { useRoutingOptions } from './routing';

const num = (v: number | null) =>
  v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/** Kontrola EZS: odběr ze zdroje, výdrž baterie a otvory bez čidla. */
export function AlarmCheck() {
  const { t } = useTranslation();
  const { project: p, dispatch, select, setFloor, setMainView, setTool } = useProjectStore();
  const { byCode } = useCatalog();
  const { profile } = useRoutingOptions();
  const { supplies } = useMemo(
    () => alarmPowerFor(p, profile, (c) => byCode.get(c) ?? null),
    [p, profile, byCode],
  );
  const openings = useMemo(() => alarmOpenings(p, (c) => byCode.get(c) ?? null), [p, byCode]);
  const bare = openings.filter((o) => o.cover !== 'contact');
  const show = (o: AlarmOpening) => {
    setMainView('plan');
    setFloor(o.floorId);
    setTool('select');
    select({ kind: 'opening', id: o.openingId });
  };
  const unitField = (id: Id, key: 'standbyMa' | 'supplyMa' | 'batteryAh' | 'backupHours') => (
    <OptionalNumberField
      label={t(`alarmCheck.${key}`)}
      value={p.alarmUnits[id]![key]}
      testId={`alarm-${key}`}
      min={0}
      onCommit={(value) => {
        dispatch(setAlarmUnit({ id, [key]: value }));
      }}
    />
  );
  const units = Object.values(p.alarmUnits).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  return (
    <section className="knx-line" data-testid="alarm-check">
      <h3>{t('alarmCheck.title')}</h3>
      <p className="hint">{t('alarmCheck.note')}</p>
      <AlarmSettings />
      {units.map((u) => {
        const row = supplies.find((x) => x.unitId === u.id);
        return (
          <div key={u.id}>
            <h4>{u.label}</h4>
            <fieldset className="plain knx-line-fields" disabled={u.locked}>
              {unitField(u.id, 'standbyMa')}
              {unitField(u.id, 'supplyMa')}
              {unitField(u.id, 'batteryAh')}
              {unitField(u.id, 'backupHours')}
            </fieldset>
            {!row ? (
              <p className="hint">{t('alarmCheck.fromPanel')}</p>
            ) : (
              <div className="table-scroll">
                <table>
                  <tbody>
                    {(['supply', 'battery'] as const).map((k) => (
                      <tr key={k} data-testid={`alarm-check-${k}`} data-status={row[k].status}>
                        <th>{t(`alarmCheck.${k}`)}</th>
                        <td>
                          <strong className={`sizing-${row[k].status}`}>
                            {t(`panelCheck.status.${row[k].status}`)}
                          </strong>
                        </td>
                        <td>
                          {k === 'supply'
                            ? t('alarmCheck.supplyValue', {
                                need: num(row.supply.needMa),
                                have: num(row.supply.haveMa),
                              })
                            : [
                                t('alarmCheck.batteryValue', {
                                  standby: num(row.battery.standbyMa),
                                  hours: num(row.battery.hours),
                                  need: num(row.battery.needAh),
                                  have: num(row.battery.haveAh),
                                }),
                                row.battery.lastsHours === null
                                  ? t('alarmCheck.lastsUnknown')
                                  : t('alarmCheck.lasts', { hours: num(row.battery.lastsHours) }),
                              ].join(' ')}
                          {row[k].missing.length > 0 && (
                            <div className="meta">
                              {t('panelCheck.missing', { list: row[k].missing.join(', ') })}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      <h3>{t('alarmCheck.openings')}</h3>
      <p className="hint">{t('alarmCheck.openingsNote')}</p>
      <p data-testid="alarm-openings-summary">
        {openings.length
          ? t('alarmCheck.openingsSummary', {
              covered: openings.length - bare.length,
              total: openings.length,
            })
          : t('alarmCheck.noOpenings')}
      </p>
      {bare.length > 0 && (
        <div className="table-scroll">
          <table className="knx-ga">
            <tbody>
              {bare.map((o) => {
                const room = o.roomId ? p.rooms[o.roomId] : undefined;
                return (
                  <tr key={o.openingId} data-testid="alarm-opening" data-cover={o.cover}>
                    <td>{p.floors[o.floorId]?.name}</td>
                    <td>{[room?.number, room?.name].filter(Boolean).join(' ') || '—'}</td>
                    <td>{[o.code, t(`alarmCheck.kind.${o.kind}`)].filter(Boolean).join(' ')}</td>
                    <td className={o.cover === 'room' ? '' : 'warn'}>
                      {t(`alarmCheck.cover.${o.cover}`)}
                    </td>
                    <td>
                      <button className="linklike" onClick={() => show(o)}>
                        {t('alarmCheck.show')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AlarmSettings() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { profile } = useRoutingOptions();
  const param = alarmParameters(p, profile);
  const rule = (key: 'backup_h' | 'usablePct') => (
    <OptionalNumberField
      label={t(`alarmCheck.${key}`)}
      value={param(key)}
      testId={`alarm-${key}`}
      above={0}
      max={key === 'backup_h' ? undefined : 100}
      onCommit={(value) => {
        dispatch(setRuleOverride({ ruleId: 'EZS.BACKUP', key, value }));
      }}
    />
  );
  return (
    <div className="knx-line-fields">
      {rule('backup_h')}
      {rule('usablePct')}
    </div>
  );
}
