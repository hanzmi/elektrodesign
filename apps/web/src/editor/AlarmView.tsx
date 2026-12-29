import {
  ALARM_CONNECTIONS,
  ALARM_TAMPERS,
  ALARM_ZONE_TYPES,
  type AlarmConnection,
  type AlarmTamper,
  type AlarmZoneType,
  type Id,
} from '@ed/core';
import {
  type AlarmLinkInput,
  type AlarmReport,
  type AlarmUnitInput,
  type AlarmZoneInput,
  alarmReport,
  freeInputs,
  panelOf,
  proposeAlarm,
  removeAlarmLink,
  removeAlarmPartition,
  removeAlarmUnit,
  removeAlarmZone,
  setAlarmLink,
  setAlarmPartition,
  setAlarmUnit,
  setAlarmZone,
} from '@ed/lowvoltage';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { deviceCaption } from '../proposalText';
import { autoCtx, ids, useProjectStore } from '../store';
import { AlarmCheck } from './AlarmCheck';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { Action } from '../ui/controls';

const nextNumber = (list: { number: number }[]) => Math.max(0, ...list.map((x) => x.number)) + 1;

function useAlarm() {
  const { project: p } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const report = useMemo(() => alarmReport(p, (c) => byCode.get(c) ?? null), [p, byCode]);
  return { p, byCode, report, nameOf: (id: Id) => deviceCaption(p, id, byCode, labels) };
}

/** Pohled EZS (v2 S3): ústředna a expandéry, podsystémy, zóny a zapojení čidel. */
export function AlarmView() {
  const { t } = useTranslation();
  const { p, byCode, report, nameOf } = useAlarm();
  const dispatch = useProjectStore((s) => s.dispatch);
  const panels = report.units.filter((u) => u.panelId === null);
  const label = (prefix: string) => {
    let n = 1;
    while (report.units.some((u) => u.label === `${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  };
  const alarmOf = (id: Id) => byCode.get(p.devices[id]!.catalogCode)?.lowVoltage?.alarm;

  return (
    <div className="knx-view alarm-view" data-testid="alarm-view">
      {!panels.length && !report.withoutUnit.length && (
        <p className="hint" data-testid="alarm-empty">
          {t('alarm.empty')}
        </p>
      )}
      {report.withoutUnit.map((deviceId) => {
        const about = alarmOf(deviceId);
        const expander = about?.unit === 'expander';
        const name = label(expander ? 'EX' : 'EZS');
        return (
          <section className="knx-line" key={deviceId}>
            <h3>{nameOf(deviceId)}</h3>
            <button
              data-testid="alarm-create"
              disabled={expander && !panels.length}
              onClick={() =>
                dispatch(
                  setAlarmUnit({
                    deviceId,
                    panelId: expander ? panels[0]!.id : null,
                    label: name,
                    inputs: about?.inputs ?? 0,
                  }),
                )
              }
            >
              {t('alarm.create', { label: name })}
            </button>
            {expander && !panels.length && <p className="hint">{t('alarm.needsPanel')}</p>}
          </section>
        );
      })}
      {panels.map((panel) => (
        <PanelCard key={panel.id} panelId={panel.id} />
      ))}
      {report.links.length > 0 && <Links />}
      {report.unlinked.length > 0 && <Unlinked />}
      {panels.length > 0 && <AlarmCheck />}
    </div>
  );
}

function Table(props: { columns: string[]; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="table-scroll">
      <table className="knx-ga">
        <thead>
          <tr>
            {props.columns.map((k) => (
              <th key={k}>{t(`alarm.${k}`)}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>{props.children}</tbody>
      </table>
    </div>
  );
}

function Cell(props: { locked: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <td className={props.wide ? 'wide' : ''}>
      <fieldset className="plain" disabled={props.locked}>
        {props.children}
      </fieldset>
    </td>
  );
}

function State({ issues, testId }: { issues: readonly string[]; testId: string }) {
  const { t } = useTranslation();
  return (
    <td data-testid={testId} className={issues.length ? 'warn' : ''}>
      {issues.length
        ? issues.map((x) => <div key={x}>{t(`alarm.issue.${x}`)}</div>)
        : t('network.ok')}
    </td>
  );
}

function RowActions(props: {
  locked: boolean;
  used?: boolean;
  onLock: (locked: boolean) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <td>
      <label className="check">
        <input
          type="checkbox"
          checked={props.locked}
          onChange={(e) => props.onLock(e.target.checked)}
        />
        {t('network.locked')}
      </label>
      <Action
        kind="danger"
        small
        disabled={props.locked || props.used === true}
        onClick={props.onRemove}
      >
        {t('alarm.remove')}
      </Action>
    </td>
  );
}

/** Prvky na sběrnici ústředny, za které jde `deviceId` zařadit (bez těch, co leží až za ním). */
function busBefore(report: AlarmReport, panelId: Id, deviceId: Id): Id[] {
  const bus = new Map<Id, Id | null>();
  for (const u of report.units) if (u.panelId === panelId) bus.set(u.deviceId, u.afterDeviceId);
  for (const l of report.links) {
    const unit = report.units.find((u) => u.id === l.unitId);
    if (l.connection === 'bus' && unit && panelOf(unit) === panelId)
      bus.set(l.deviceId, l.afterDeviceId);
  }
  const behind = (id: Id | null): boolean =>
    id !== null && (id === deviceId || behind(bus.get(id) ?? null));
  return [...bus.keys()].filter((id) => !behind(id));
}

function AfterField(props: {
  panelId: Id;
  deviceId: Id;
  value: Id | null;
  onChange: (after: Id | null) => void;
}) {
  const { t } = useTranslation();
  const { report, nameOf } = useAlarm();
  return (
    <SelectField
      label=""
      value={props.value ?? ''}
      testId="alarm-after"
      options={[
        ['', t('alarm.direct')],
        ...busBefore(report, props.panelId, props.deviceId).map((id): [string, string] => [
          id,
          nameOf(id),
        ]),
      ]}
      onChange={(v) => props.onChange((v || null) as Id | null)}
    />
  );
}

function PanelCard({ panelId }: { panelId: Id }) {
  const { t } = useTranslation();
  const { p, report, nameOf } = useAlarm();
  const dispatch = useProjectStore((s) => s.dispatch);
  const units = report.units.filter((u) => u.id === panelId || u.panelId === panelId);
  const partitions = report.partitions.filter((x) => x.panelId === panelId);
  const zones = report.zones.filter((x) => x.panelId === panelId);
  return (
    <section className="knx-line" data-testid="alarm-panel">
      <h3>{t('alarm.units')}</h3>
      <Table columns={['label', 'device', 'inputs', 'used', 'after']}>
        {units.map((u) => {
          const save = (change: AlarmUnitInput) => dispatch(setAlarmUnit({ id: u.id, ...change }));
          return (
            <tr key={u.id} data-testid="alarm-unit">
              <Cell locked={u.locked}>
                <TextField label="" value={u.label} onCommit={(label) => save({ label })} />
              </Cell>
              <td>{nameOf(u.deviceId)}</td>
              <Cell locked={u.locked}>
                <NumberField
                  label=""
                  value={u.inputs}
                  testId="alarm-inputs"
                  onCommit={(inputs) => save({ inputs })}
                />
              </Cell>
              <td>{u.usedInputs}</td>
              <Cell locked={u.locked}>
                {u.panelId && (
                  <AfterField
                    panelId={u.panelId}
                    deviceId={u.deviceId}
                    value={u.afterDeviceId}
                    onChange={(afterDeviceId) => save({ afterDeviceId })}
                  />
                )}
              </Cell>
              <RowActions
                locked={u.locked}
                used={
                  u.devices > 0 ||
                  (u.panelId === null && units.length + zones.length + partitions.length > 1)
                }
                onLock={(locked) => save({ locked })}
                onRemove={() => dispatch(removeAlarmUnit({ id: u.id }))}
              />
            </tr>
          );
        })}
      </Table>

      <h3>{t('alarm.partitions')}</h3>
      <button
        data-testid="alarm-add-partition"
        onClick={() => {
          const n = nextNumber(partitions);
          dispatch(setAlarmPartition({ panelId, number: n, name: t('alarm.newPartition', { n }) }));
        }}
      >
        {t('alarm.addPartition')}
      </button>
      {partitions.length > 0 && (
        <Table columns={['number', 'name', 'zones', 'state']}>
          {partitions.map((x) => (
            <tr key={x.id} data-testid="alarm-partition">
              <Cell locked={x.locked}>
                <NumberField
                  label=""
                  value={x.number}
                  onCommit={(number) => dispatch(setAlarmPartition({ id: x.id, number }))}
                />
              </Cell>
              <Cell locked={x.locked} wide>
                <TextField
                  label=""
                  value={x.name}
                  onCommit={(name) => dispatch(setAlarmPartition({ id: x.id, name }))}
                />
              </Cell>
              <td>{x.zones}</td>
              <State issues={x.issues} testId="alarm-partition-state" />
              <RowActions
                locked={x.locked}
                used={x.zones > 0}
                onLock={(locked) => dispatch(setAlarmPartition({ id: x.id, locked }))}
                onRemove={() => dispatch(removeAlarmPartition({ id: x.id }))}
              />
            </tr>
          ))}
        </Table>
      )}

      <h3>{t('alarm.zones')}</h3>
      <button
        data-testid="alarm-add-zone"
        onClick={() => {
          const n = nextNumber(zones);
          dispatch(setAlarmZone({ panelId, number: n, name: t('alarm.newZone', { n }) }));
        }}
      >
        {t('alarm.addZone')}
      </button>
      {zones.length > 0 && (
        <Table columns={['number', 'name', 'type', 'inPartitions', 'knxAddress', 'state']}>
          {zones.map((x) => {
            const save = (change: AlarmZoneInput) =>
              dispatch(setAlarmZone({ id: x.id, ...change }));
            return (
              <tr key={x.id} data-testid="alarm-zone">
                <Cell locked={x.locked}>
                  <NumberField label="" value={x.number} onCommit={(number) => save({ number })} />
                </Cell>
                <Cell locked={x.locked} wide>
                  <TextField label="" value={x.name} onCommit={(name) => save({ name })} />
                </Cell>
                <Cell locked={x.locked}>
                  <SelectField
                    label=""
                    value={x.type}
                    testId="alarm-zone-type"
                    options={ALARM_ZONE_TYPES.map((v) => [v, t(`alarm.types.${v}`)])}
                    onChange={(v) => save({ type: v as AlarmZoneType })}
                  />
                </Cell>
                <Cell locked={x.locked}>
                  {partitions.map((v) => (
                    <label className="check" key={v.id}>
                      <input
                        type="checkbox"
                        checked={x.partitionIds.includes(v.id)}
                        onChange={(e) =>
                          save({
                            partitionIds: e.target.checked
                              ? [...x.partitionIds, v.id]
                              : x.partitionIds.filter((y) => y !== v.id),
                          })
                        }
                      />
                      {v.name}
                    </label>
                  ))}
                </Cell>
                <Cell locked={x.locked}>
                  <TextField
                    label=""
                    value={x.knxAddress ?? ''}
                    testId="alarm-zone-knx"
                    onCommit={(v) => save({ knxAddress: v.trim() || null })}
                  />
                  {Object.values(p.groupAddresses).find((g) => g.address === x.knxAddress)?.name}
                </Cell>
                <State issues={x.issues} testId="alarm-zone-state" />
                <RowActions
                  locked={x.locked}
                  used={x.detectors > 0}
                  onLock={(locked) => save({ locked })}
                  onRemove={() => dispatch(removeAlarmZone({ id: x.id }))}
                />
              </tr>
            );
          })}
        </Table>
      )}
    </section>
  );
}

function Links() {
  const { t } = useTranslation();
  const { p, byCode, report, nameOf } = useAlarm();
  const dispatch = useProjectStore((s) => s.dispatch);
  const alarmOf = (id: Id) => byCode.get(p.devices[id]!.catalogCode)?.lowVoltage?.alarm;
  const inputOptions = (list: number[]) =>
    list.map((i): [string, string] => [String(i), String(i + 1)]);
  return (
    <section className="knx-line" data-testid="alarm-links">
      <h3>{t('alarm.links')}</h3>
      <Table
        columns={[
          'device',
          'unit',
          'connection',
          'input',
          'tamper',
          'tamperInput',
          'after',
          'zone',
          'standbyMa',
          'alarmMa',
          'state',
        ]}
      >
        {report.links.map((l) => {
          const unit = report.units.find((u) => u.id === l.unitId)!;
          const save = (change: AlarmLinkInput) => dispatch(setAlarmLink({ id: l.id, ...change }));
          const free = freeInputs(p, l.unitId, l.id);
          /** Přepnutí na vstup jiné jednotky nebo z jiného zapojení potřebuje volné vstupy. */
          const inputsAt = (unitId: Id): AlarmLinkInput | null => {
            const [input, tamperInput] = freeInputs(p, unitId, l.id);
            if (input === undefined) return null;
            if (l.tamper !== 'separate') return { input };
            return tamperInput === undefined ? { input, tamper: 'none' } : { input, tamperInput };
          };
          return (
            <tr key={l.id} data-testid="alarm-link">
              <td>{nameOf(l.deviceId)}</td>
              <Cell locked={l.locked}>
                <SelectField
                  label=""
                  value={l.unitId}
                  testId="alarm-link-unit"
                  options={report.units
                    .filter((u) => l.connection !== 'input' || inputsAt(u.id) || u.id === l.unitId)
                    .map((u) => [u.id, u.label])}
                  onChange={(v) => {
                    const next = report.units.find((u) => u.id === v)!;
                    save({
                      unitId: next.id,
                      ...(l.connection === 'input' && inputsAt(next.id)),
                      ...(panelOf(next) !== panelOf(unit) && { zoneId: null }),
                    });
                  }}
                />
              </Cell>
              <Cell locked={l.locked}>
                <SelectField
                  label=""
                  value={l.connection}
                  testId="alarm-link-connection"
                  options={ALARM_CONNECTIONS.filter(
                    (v) => v !== 'input' || l.connection === 'input' || free.length > 0,
                  ).map((v) => [v, t(`alarm.connections.${v}`)])}
                  onChange={(v) =>
                    save({
                      connection: v as AlarmConnection,
                      ...(v === 'input' && inputsAt(l.unitId)),
                    })
                  }
                />
              </Cell>
              <Cell locked={l.locked}>
                {l.input !== null && (
                  <SelectField
                    label=""
                    value={String(l.input)}
                    testId="alarm-link-input"
                    options={inputOptions(free.filter((i) => i !== l.tamperInput))}
                    onChange={(v) => save({ input: Number(v) })}
                  />
                )}
              </Cell>
              <Cell locked={l.locked}>
                {l.connection === 'input' && (
                  <SelectField
                    label=""
                    value={l.tamper}
                    testId="alarm-link-tamper"
                    options={ALARM_TAMPERS.filter(
                      (v) => v !== 'separate' || l.tamper === v || free.length > 1,
                    ).map((v) => [v, t(`alarm.tampers.${v}`)])}
                    onChange={(v) =>
                      save({
                        tamper: v as AlarmTamper,
                        ...(v === 'separate' && {
                          tamperInput: free.find((i) => i !== l.input) ?? null,
                        }),
                      })
                    }
                  />
                )}
              </Cell>
              <Cell locked={l.locked}>
                {l.tamperInput !== null && (
                  <SelectField
                    label=""
                    value={String(l.tamperInput)}
                    options={inputOptions(free.filter((i) => i !== l.input))}
                    onChange={(v) => save({ tamperInput: Number(v) })}
                  />
                )}
              </Cell>
              <Cell locked={l.locked}>
                {l.connection === 'bus' && (
                  <AfterField
                    panelId={panelOf(unit)}
                    deviceId={l.deviceId}
                    value={l.afterDeviceId}
                    onChange={(afterDeviceId) => save({ afterDeviceId })}
                  />
                )}
              </Cell>
              <Cell locked={l.locked}>
                <SelectField
                  label=""
                  value={l.zoneId ?? ''}
                  testId="alarm-link-zone"
                  options={[
                    ['', t('alarm.noZone')],
                    ...report.zones
                      .filter((x) => x.panelId === panelOf(unit))
                      .map((x): [string, string] => [x.id, `${x.number} ${x.name}`]),
                  ]}
                  onChange={(v) => save({ zoneId: (v || null) as Id | null })}
                />
              </Cell>
              {(['standbyMa', 'alarmMa'] as const).map((k) => (
                <Cell key={k} locked={l.locked || l.connection === 'wireless'}>
                  <OptionalNumberField
                    label=""
                    value={l[k] ?? alarmOf(l.deviceId)?.[k] ?? null}
                    testId={`alarm-link-${k}`}
                    onCommit={(v) => save({ [k]: v })}
                  />
                </Cell>
              ))}
              <State issues={l.issues} testId="alarm-link-state" />
              <RowActions
                locked={l.locked}
                onLock={(locked) => save({ locked })}
                onRemove={() => dispatch(removeAlarmLink({ id: l.id }))}
              />
            </tr>
          );
        })}
      </Table>
    </section>
  );
}

/** Nezapojené prvky: zapojit jeden ručně, nebo návrh pro všechny. */
function Unlinked() {
  const { t } = useTranslation();
  const { p, byCode, report, nameOf } = useAlarm();
  const batch = useProjectStore((s) => s.batch);
  const [open, setOpen] = useState(false);
  const itemOf = (c: string) => byCode.get(c) ?? null;
  const plan = useMemo(
    () => (open ? proposeAlarm(p, { itemOf: (c) => byCode.get(c) ?? null, ids }) : null),
    [open, p, byCode],
  );
  const one = (deviceId: Id) => proposeAlarm(p, { itemOf, ids, only: [deviceId] });
  const hasPanel = report.units.length > 0;
  return (
    <section className="knx-line" data-testid="alarm-unlinked">
      <h3>{t('alarm.unlinked')}</h3>
      <ul className="knx-members">
        {report.unlinked.map((id) => (
          <li key={id} data-testid="alarm-unlinked-device">
            {nameOf(id)}{' '}
            <button
              disabled={!hasPanel || p.devices[id]!.locked}
              onClick={() => {
                const { commands } = one(id);
                if (commands.length) batch(commands, t('alarm.connect'));
                else setOpen(true);
              }}
            >
              {t('alarm.connect')}
            </button>
          </li>
        ))}
      </ul>
      {!plan ? (
        <button data-testid="alarm-propose" onClick={() => setOpen(true)}>
          {t('alarm.propose')}
        </button>
      ) : (
        <>
          <h3>{t('alarm.proposal')}</h3>
          {plan.warnings.length > 0 && (
            <ul className="proposal-warnings">
              {plan.warnings.map((w) => (
                <li key={w.code} data-code={w.code}>
                  {t(`alarm.warning.${w.code}`, { count: w.count })}
                </li>
              ))}
            </ul>
          )}
          {plan.links.length === 0 ? (
            <p className="hint">{t('alarm.nothing')}</p>
          ) : (
            <ul className="knx-members" data-testid="alarm-changes">
              {plan.links.map((l) => {
                const zone = l.zoneId ? plan.preview.alarmZones[l.zoneId] : undefined;
                return (
                  <li key={l.id}>
                    {nameOf(l.deviceId)} → {plan.preview.alarmUnits[l.unitId]!.label}
                    {l.input === null
                      ? ` · ${t(`alarm.connections.${l.connection}`)}`
                      : ` · ${t('alarm.input')} ${l.input + 1}`}
                    {zone && ` · ${t('alarm.zone')} ${zone.number} ${zone.name}`}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="knx-line-fields">
            <button
              data-testid="alarm-apply"
              disabled={!plan.commands.length}
              onClick={() => {
                batch(plan.commands, t('alarm.proposal'), autoCtx);
                setOpen(false);
              }}
            >
              {t('alarm.apply', { count: plan.links.length })}
            </button>
            <button onClick={() => setOpen(false)}>{t('alarm.cancel')}</button>
          </div>
        </>
      )}
    </section>
  );
}
