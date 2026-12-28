import { dinProducts } from '@ed/catalog';
import {
  ACTUATOR_CHANNEL_TYPES,
  type ActuatorChannelType,
  type Id,
  KNX_BUS_KINDS,
  PANEL_DEVICE_KINDS,
  PHASES,
  type PanelDevice,
  type Phase,
  type PanelDeviceKind,
} from '@ed/core';
import {
  addPanelDevice,
  createPanel,
  nextPanelDeviceLabel,
  nextPanelLabel,
  occupancy,
  outputPairRule,
  channelName,
  outputUsage,
  actuatorLedVoltage,
  directSupply,
  isLedActuator,
  isMainsPsu,
  supplyKinds,
  panelOccupancy,
  panelTree,
  duplicatePanelDevice,
  parallelSupplies,
  removePanelDevice,
  circuitAt,
  connectToPanelDeviceRule,
  replacePanelDevice,
  setCircuitPhase,
  updatePanel,
  updatePanelDevice,
} from '@ed/electrical';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ProductField } from './ProductField';
import { BlindGroups } from './BlindGroups';
import { DcBars } from './DcBars';
import { categoryIn, ledChannelsIn, useCatalog } from '../catalog';
import { useCircuitLabels } from './circuit-labels';
import { ids, useProjectStore } from '../store';
import { deviceCaption } from '../proposalText';
import { LedChannels } from './LedChannels';
import { LedFuse } from './LedFuse';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { Action } from '../ui/controls';

export { nextPanelDeviceLabel, nextPanelLabel };

/** Vlastnosti rozvaděče („Port view“): přístroje pod chrániči, vývody a připojené prvky. */
export function PanelProperties(props: { deviceId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch, setPanelViewId, setMainView } = useProjectStore();
  const panel = Object.values(p.panels).find((x) => x.deviceId === props.deviceId);
  const [open, setOpen] = useState<Id | null>(null);

  const { byCode } = useCatalog();
  if (!panel)
    return (
      <div className="panel-devices" data-testid="panel-create">
        <p className="hint">{t('panelBoard.notPanel')}</p>
        <button
          onClick={() =>
            dispatch(createPanel({ deviceId: props.deviceId, label: nextPanelLabel(p) }))
          }
        >
          {t('panelBoard.create')}
        </button>
      </div>
    );

  const models = dinProducts(p);
  const occ = panelOccupancy(p, panel.id, categoryIn(p, byCode), ledChannelsIn(p, byCode));
  const others = Object.values(p.panels).filter((x) => x.id !== panel.id);
  const add = (kind: PanelDeviceKind) =>
    dispatch(
      addPanelDevice({ panelId: panel.id, kind, label: nextPanelDeviceLabel(p, panel.id, kind) }),
    );
  return (
    <div className="panel-devices" data-testid="panel-board">
      <h4>{t('panelBoard.title', { label: panel.label || '?' })}</h4>
      <button
        data-testid="panel-open-view"
        onClick={() => {
          setPanelViewId(panel.id);
          setMainView('panel');
        }}
      >
        {t('panelView.open')}
      </button>
      <TextField
        label={t('panelBoard.label')}
        value={panel.label}
        testId="panel-label"
        onCommit={(v) => dispatch(updatePanel({ id: panel.id, label: v }))}
      />
      <SelectField
        label={t('panelBoard.fedFrom')}
        value={panel.fedFrom ?? ''}
        options={[
          ['', t('panelBoard.fedFromNone')],
          ...others.map((x) => [x.id, x.label] as [string, string]),
        ]}
        onChange={(v) => dispatch(updatePanel({ id: panel.id, fedFrom: (v || null) as Id | null }))}
      />
      {p.floorOrder.length > 1 && (
        <fieldset className="panel-floors">
          <legend>{t('panelBoard.floors')}</legend>
          <label className="check">
            <input
              type="checkbox"
              checked={panel.floorIds === null}
              onChange={(e) =>
                dispatch(
                  updatePanel({
                    id: panel.id,
                    floorIds: e.target.checked ? null : [...p.floorOrder],
                  }),
                )
              }
            />
            {t('panelBoard.allFloors')}
          </label>
          {panel.floorIds !== null &&
            p.floorOrder.map((f) => (
              <label key={f} className="check">
                <input
                  type="checkbox"
                  checked={panel.floorIds!.includes(f)}
                  onChange={(e) =>
                    dispatch(
                      updatePanel({
                        id: panel.id,
                        floorIds: e.target.checked
                          ? [...panel.floorIds!, f]
                          : panel.floorIds!.filter((x) => x !== f),
                      }),
                    )
                  }
                />
                {p.floors[f]?.name}
              </label>
            ))}
        </fieldset>
      )}
      <p className="meta" data-testid="panel-occupancy">
        {t('link.occupancy', { used: occ.used, total: occ.total })}
      </p>
      <PhaseBars panelId={panel.id} />
      <DcBars panelId={panel.id} />
      <div className="row">
        {models.length > 0 && (
          <select
            aria-label="Přidat přístroj DIN z katalogu"
            value=""
            onChange={(e) => {
              const m = models.find((v) => v.code === e.target.value);
              if (m)
                dispatch(
                  addPanelDevice({
                    panelId: panel.id,
                    kind: m.kind,
                    modelCode: m.code,
                    label: nextPanelDeviceLabel(p, panel.id, m.kind),
                  }),
                );
            }}
          >
            <option value="" disabled>
              + Přístroj DIN z katalogu…
            </option>
            {PANEL_DEVICE_KINDS.filter((k) => models.some((m) => m.kind === k)).map((k) => (
              <optgroup key={k} label={t(`panelDevice.kind.${k}`)}>
                {models
                  .filter((m) => m.kind === k)
                  .map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.manufacturer} {m.name} · {m.code}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        )}
        {PANEL_DEVICE_KINDS.map((k) => (
          <button key={k} data-testid={`panel-add-${k}`} onClick={() => add(k)}>
            + {t(`panelDevice.kind.${k}`)}
          </button>
        ))}
      </div>
      {panelTree(p, panel.id).map((g, gi) => (
        <div key={g.rcd?.id ?? `rest-${gi}`} className="pd-group">
          {g.rcd && <PanelDeviceRow pd={g.rcd} open={open === g.rcd.id} onToggle={setOpen} />}
          <div className={g.rcd ? 'pd-children' : ''}>
            {g.devices.map((pd) => (
              <PanelDeviceRow key={pd.id} pd={pd} open={open === pd.id} onToggle={setOpen} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Počet obvodů na fázích L1–L3 (jako „PoE Power Used“ v UniFi; příkony až s katalogem). */
function PhaseBars(props: { panelId: Id }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const count: Record<'L1' | 'L2' | 'L3', number> = { L1: 0, L2: 0, L3: 0 };
  for (const c of Object.values(p.circuits)) {
    if (p.panelDevices[c.panelDeviceId]?.panelId !== props.panelId) continue;
    if (c.phase === '3f') for (const k of ['L1', 'L2', 'L3'] as const) count[k] += 1;
    else if (c.phase) count[c.phase] += 1;
  }
  const max = Math.max(1, ...Object.values(count));
  if (count.L1 + count.L2 + count.L3 === 0) return null;
  return (
    <div className="phase-bars" data-testid="phase-bars" title={t('panelBoard.phaseLoad')}>
      {(['L1', 'L2', 'L3'] as const).map((k) => (
        <div key={k} className="phase-bar">
          <span>{k}</span>
          <span className="bar">
            <span style={{ width: `${(100 * count[k]) / max}%` }} />
          </span>
          <span className="meta">{count[k]}</span>
        </div>
      ))}
    </div>
  );
}

function summary(t: TFunction, pd: PanelDevice): string {
  const parts: string[] = [];
  if (pd.characteristic || pd.ratedCurrentA)
    parts.push(`${pd.characteristic ?? ''}${pd.ratedCurrentA ?? '?'}`);
  if (pd.poles) parts.push(`${pd.poles}P`);
  if (pd.dcVoltageV) parts.push(`${pd.dcVoltageV} V`);
  if (pd.dcPowerW) parts.push(`${pd.dcPowerW} W`);
  if (pd.residualMa) parts.push(`${pd.residualMa} mA${pd.rcdType ? ` ${pd.rcdType}` : ''}`);
  if (pd.kind === 'knxBinaryInput')
    return pd.channels ? t('panelDevice.inputsShort', { n: pd.channels }) : '';
  if (pd.kind === 'knxActuator')
    parts.push(
      `${pd.channels ?? '?'}× ${pd.channelType ? t(`panelDevice.channelType.${pd.channelType}`) : ''}`.trim(),
    );
  return parts.join(' · ');
}

function PanelDeviceRow(props: {
  pd: PanelDevice;
  open: boolean;
  onToggle: (id: Id | null) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch, select } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const { pd } = props;
  const categoryOf = categoryIn(p, byCode);
  const occ = occupancy(p, pd.id, categoryOf, ledChannelsIn(p, byCode));
  const upd = (f: Parameters<typeof updatePanelDevice>[0]) => dispatch(updatePanelDevice(f));
  const rcds = Object.values(p.panelDevices).filter(
    (x) => x.panelId === pd.panelId && x.kind === 'rcd' && x.id !== pd.id,
  );
  const usage = outputUsage(p, pd.id, categoryOf, ledChannelsIn(p, byCode));
  const phase = circuitAt(p, pd.id, 1)?.phase ?? null;
  return (
    <div className={`pd-row ${props.open ? 'open' : ''}`} data-testid="panel-device">
      <button className="pd-head" onClick={() => props.onToggle(props.open ? null : pd.id)}>
        <strong>{pd.label || '?'}</strong>
        <span>{t(`panelDevice.kind.${pd.kind}`)}</span>
        <span className="meta">{summary(t, pd)}</span>
        {phase && (
          <span className="pd-phase" data-testid="pd-phase">
            {phase}
          </span>
        )}
        {occ.total > 0 && (
          <span className="pd-occ" data-testid="pd-occupancy">
            {occ.used}/{occ.total}
          </span>
        )}
      </button>
      {!props.open && usage.length === 1 && usage[0]!.devices.length > 0 && (
        <p className="meta pd-circuit">
          {usage[0]!.devices.length} · {deviceCaption(p, usage[0]!.devices[0]!, byCode, labels)}
        </p>
      )}
      {props.open && (
        <div className="pd-body">
          <PanelDeviceParameters pd={pd} />
          {(pd.kind === 'breaker' || pd.kind === 'rcbo') && (
            <SelectField
              label={t('phase.label')}
              value={phase ?? ''}
              testId="pd-phase-select"
              options={[['', t('phase.none')], ...PHASES.map((ph) => [ph, ph] as [string, string])]}
              onChange={(v) =>
                dispatch(
                  setCircuitPhase({ panelDeviceId: pd.id, phase: (v || null) as Phase | null }),
                )
              }
            />
          )}
          {pd.kind !== 'rcd' && rcds.length > 0 && (
            <SelectField
              label={t('panelDevice.rcd')}
              value={pd.rcdId ?? ''}
              options={[['', '—'], ...rcds.map((x) => [x.id, x.label] as [string, string])]}
              onChange={(v) => upd({ id: pd.id, rcdId: (v || null) as Id | null })}
            />
          )}
          <SupplyField pd={pd} label={t('panelDevice.supply')} testId="pd-supply" />
          {usage.length > 0 && (
            <ul className="pd-outputs" data-testid="pd-outputs">
              {usage.map((u) => (
                <li key={u.channel}>
                  <span className="pd-port">{u.name}</span>
                  {u.devices.length === 0 && u.controllers.length === 0 && (
                    <span className="meta">
                      {u.led === null
                        ? t('link.free')
                        : t('link.ledOf', { name: channelName(u.led) })}
                    </span>
                  )}
                  {u.devices.map((id) => (
                    <button
                      key={id}
                      className="linklike"
                      onClick={() => select({ kind: 'device', id })}
                    >
                      {deviceCaption(p, id, byCode, labels)}
                    </button>
                  ))}
                  {u.controllers.map((id) => (
                    <button
                      key={id}
                      className="linklike ctl"
                      onClick={() => select({ kind: 'device', id })}
                    >
                      ⇠ {deviceCaption(p, id, byCode, labels)}
                    </button>
                  ))}
                </li>
              ))}
            </ul>
          )}
          <button
            data-testid="pd-duplicate"
            onClick={() => {
              const newId = ids.next();
              dispatch(duplicatePanelDevice({ id: pd.id, newId }));
              props.onToggle(newId);
            }}
          >
            {t('panelDevice.duplicate')}
          </button>
          <Action kind="danger" onClick={() => dispatch(removePanelDevice({ id: pd.id }))}>
            {t('action.delete')}
          </Action>
        </div>
      )}
    </div>
  );
}

/** Z čeho je aktor nebo zdroj 12/24 V napájen: jistič, u LED aktoru zdroj 12/24 V. */
export function SupplyField({
  pd,
  label,
  testId,
}: {
  pd: PanelDevice;
  label: string;
  testId: string;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  if (pd.kind !== 'knxActuator' && !isMainsPsu(pd)) return null;
  const kinds = supplyKinds(pd);
  const choices = Object.values(p.panelDevices)
    .filter((x) => x.panelId === pd.panelId && x.id !== pd.id && kinds.includes(x.kind))
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }));
  const auto = directSupply(p, { ...pd, supplyId: null });
  const field = (
    <SelectField
      label={label}
      value={choices.some((x) => x.id === pd.supplyId) ? pd.supplyId! : ''}
      testId={testId}
      options={[
        ['', auto ? t('panelDevice.supplyAuto', { label: auto.label }) : t('panelView.fedByNone')],
        ...choices.map(
          (x) => [x.id, `${x.label} · ${t(`panelDevice.kind.${x.kind}`)}`] as [string, string],
        ),
      ]}
      onChange={(v) =>
        dispatch(updatePanelDevice({ id: pd.id, supplyId: (v || null) as Id | null }))
      }
    />
  );
  if (!isLedActuator(pd) || choices.length > 0) return field;
  const volts = actuatorLedVoltage(p, (code) => byCode.get(code) ?? null, pd.id);
  return (
    <>
      {field}
      <p className="hint" data-testid="pd-no-dc">
        {t('panelDevice.noDcSupply')}
      </p>
      <button
        data-testid="pd-add-dc"
        onClick={() =>
          dispatch(
            addPanelDevice({
              panelId: pd.panelId,
              kind: 'dcSupply',
              label: nextPanelDeviceLabel(p, pd.panelId, 'dcSupply'),
              dcVoltageV: volts,
              place: true,
            }),
          )
        }
      >
        {volts ? t('panelDevice.addDcVolts', { v: volts }) : t('panelDevice.addDc')}
      </button>
    </>
  );
}

/** Volba „binární vstup“ v druhu kanálů. */
const BINARY_INPUT = 'binaryInput';

/** Parametry přístroje společné pro panel vlastností i pohled Rozvaděč (druh, kanály, jmenovité hodnoty). */
export function PanelDeviceParameters({ pd }: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const upd = (f: Parameters<typeof updatePanelDevice>[0]) => dispatch(updatePanelDevice(f));
  const knxChannels = pd.kind === 'knxActuator' || pd.kind === 'knxBinaryInput';
  // systémové přístroje KNX nemají kanály ani jmenovitý proud, jen odběr ze sběrnice
  const knxSystem = !knxChannels && (KNX_BUS_KINDS.includes(pd.kind) || pd.kind === 'knxCoupler');
  const parallel = parallelSupplies(p, pd);
  const ledVolts =
    actuatorLedVoltage(p, (code) => byCode.get(code) ?? null, pd.id) ??
    directSupply(p, pd)?.dcVoltageV ??
    null;
  // změna druhu kanálů připojené prvky neodpojí, jen upozorní na nevhodné
  const unsuitable = Object.values(p.connections).filter((c) => {
    if (c.to.kind !== 'panelDevice' || c.to.panelDeviceId !== pd.id) return false;
    const item = byCode.get(p.devices[c.deviceId]?.catalogCode ?? '') ?? null;
    const rule = connectToPanelDeviceRule(item, pd);
    return !rule.ok && rule.reason === 'channelType';
  }).length;
  // žaluzie na univerzálním aktoru bez volné dvojice výstupů
  const pairConflicts = Object.values(p.connections).filter(
    (c) =>
      c.to.kind === 'panelDevice' &&
      c.to.panelDeviceId === pd.id &&
      categoryIn(p, byCode)(c.deviceId) === 'blind' &&
      !outputPairRule(p, c.deviceId, c.to, categoryIn(p, byCode)).ok,
  ).length;
  // barevný LED pásek bez dost volných kanálů vedle sebe (po změně počtu nebo druhu kanálů)
  const ledConflicts = Object.values(p.connections).filter(
    (c) =>
      c.to.kind === 'panelDevice' &&
      c.to.panelDeviceId === pd.id &&
      pd.channelType === 'ledCv' &&
      !outputPairRule(p, c.deviceId, c.to, categoryIn(p, byCode), ledChannelsIn(p, byCode)).ok,
  ).length;
  return (
    <>
      <ProductField pd={pd} />
      <TextField
        label={t('panelDevice.label')}
        value={pd.label}
        testId="pd-label"
        onCommit={(v) => upd({ id: pd.id, label: v })}
      />
      <SelectField
        label={t('panelDevice.kindLabel')}
        testId="pd-kind"
        value={pd.kind}
        options={PANEL_DEVICE_KINDS.map((k) => [k, t(`panelDevice.kind.${k}`)])}
        onChange={(v) => dispatch(replacePanelDevice({ id: pd.id, kind: v as PanelDeviceKind }))}
      />
      {(pd.kind === 'breaker' || pd.kind === 'rcbo') && (
        <SelectField
          label={t('panelDevice.characteristic')}
          value={pd.characteristic ?? ''}
          options={[
            ['', '—'],
            ['B', 'B'],
            ['C', 'C'],
            ['D', 'D'],
          ]}
          onChange={(v) => upd({ id: pd.id, characteristic: v || null })}
        />
      )}
      {knxChannels && (
        <>
          <SelectField
            label={t('panelDevice.channelTypeLabel')}
            testId="pd-channel-type"
            value={pd.kind === 'knxBinaryInput' ? BINARY_INPUT : (pd.channelType ?? '')}
            options={[
              ['', '—'],
              ...ACTUATOR_CHANNEL_TYPES.map(
                (c) => [c, t(`panelDevice.channelType.${c}`)] as [string, string],
              ),
              [BINARY_INPUT, t('panelDevice.binaryInput')],
            ]}
            onChange={(v) => {
              // binární vstup je jiný přístroj než aktor: volba vymění druh přístroje
              const channelType = (v || null) as ActuatorChannelType | null;
              if (v === BINARY_INPUT)
                dispatch(replacePanelDevice({ id: pd.id, kind: 'knxBinaryInput' }));
              else if (pd.kind === 'knxBinaryInput')
                dispatch(replacePanelDevice({ id: pd.id, kind: 'knxActuator', channelType }));
              else upd({ id: pd.id, channelType });
            }}
          />
          {ledConflicts > 0 && (
            <p className="hint warn" data-testid="pd-led-conflict">
              {t('panelDevice.ledConflict')}
            </p>
          )}
          {pairConflicts > 0 && (
            <p className="hint warn" data-testid="pd-pair-conflict">
              {t('panelDevice.pairConflict')}
            </p>
          )}
          {unsuitable > 0 && (
            <p className="hint warn" data-testid="pd-unsuitable">
              {t('panelDevice.unsuitable', { count: unsuitable })}
            </p>
          )}
          <OptionalNumberField
            label={t(pd.kind === 'knxBinaryInput' ? 'panelDevice.inputs' : 'panelDevice.channels')}
            value={pd.channels}
            testId="pd-channels"
            onCommit={(v) => upd({ id: pd.id, channels: v })}
          />
          <BlindGroups pd={pd} />
          {isLedActuator(pd) && (
            <>
              <OptionalNumberField
                label={t('panelDevice.channelMaxA')}
                value={pd.channelMaxA ?? null}
                testId="pd-channel-max"
                onCommit={(v) => upd({ id: pd.id, channelMaxA: v })}
              />
              {pd.channelMaxA && ledVolts && (
                <p className="meta">
                  {t('panelDevice.channelMaxW', {
                    w: (pd.channelMaxA * ledVolts).toLocaleString('cs-CZ'),
                    v: ledVolts,
                  })}
                </p>
              )}
              <LedFuse pd={pd} />
              <LedChannels panelDeviceId={pd.id} />
            </>
          )}
          <OptionalNumberField
            label={t('panelDevice.busCurrent')}
            value={pd.busCurrentMa}
            onCommit={(v) => upd({ id: pd.id, busCurrentMa: v })}
          />
        </>
      )}
      {knxSystem && (
        <OptionalNumberField
          label={t('panelDevice.busCurrent')}
          value={pd.busCurrentMa}
          onCommit={(v) => upd({ id: pd.id, busCurrentMa: v })}
        />
      )}
      {pd.kind === 'dcSupply' && (
        <>
          <OptionalNumberField
            label={t('dc.voltageV')}
            value={pd.dcVoltageV ?? null}
            testId="pd-dc-voltage"
            onCommit={(v) => upd({ id: pd.id, dcVoltageV: v })}
          />
          <OptionalNumberField
            label={t('dc.powerW')}
            value={pd.dcPowerW ?? null}
            testId="pd-dc-power"
            onCommit={(v) => upd({ id: pd.id, dcPowerW: v })}
          />
          <label className="check">
            <input
              type="checkbox"
              data-testid="pd-parallel"
              checked={pd.parallel ?? false}
              onChange={(e) => upd({ id: pd.id, parallel: e.target.checked })}
            />
            {t('dc.parallel')}
          </label>
          {pd.parallel && (
            <p className={parallel.length > 1 ? 'meta' : 'hint'} data-testid="pd-parallel-state">
              {parallel.length > 1
                ? t('dc.parallelWith', {
                    labels: parallel
                      .filter((x) => x.id !== pd.id)
                      .map((x) => x.label)
                      .join(', '),
                    w: parallel.every((x) => x.dcPowerW)
                      ? parallel.reduce((n, x) => n + x.dcPowerW!, 0).toLocaleString('cs-CZ')
                      : '?',
                  })
                : t('dc.parallelAlone')}
            </p>
          )}
        </>
      )}
      {!knxChannels && !knxSystem && (
        <OptionalNumberField
          label={t('panelDevice.ratedCurrent')}
          value={pd.ratedCurrentA}
          testId="pd-rated"
          onCommit={(v) => upd({ id: pd.id, ratedCurrentA: v })}
        />
      )}
      {!knxChannels && !knxSystem && (
        <OptionalNumberField
          label={t('panelDevice.poles')}
          value={pd.poles}
          onCommit={(v) => upd({ id: pd.id, poles: v })}
        />
      )}
      {(pd.kind === 'rcd' || pd.kind === 'rcbo') && (
        <>
          <OptionalNumberField
            label={t('panelDevice.residual')}
            value={pd.residualMa}
            onCommit={(v) => upd({ id: pd.id, residualMa: v })}
          />
          <SelectField
            label={t('panelDevice.rcdType')}
            value={pd.rcdType ?? ''}
            options={[
              ['', '—'],
              ['AC', 'AC'],
              ['A', 'A'],
              ['F', 'F'],
              ['B', 'B'],
            ]}
            onChange={(v) => upd({ id: pd.id, rcdType: v || null })}
          />
        </>
      )}
    </>
  );
}
