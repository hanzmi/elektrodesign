import { useNavStore } from '../navigate';
import { SelectionHead } from './SelectionCard';
import { type Id, RACK_DEVICE_KINDS, type RackDevice, type RackDeviceKind } from '@ed/core';
import {
  type CablingChange,
  switchPortAt,
  rackModels,
  setRackDeviceModel,
  hasPoe,
  canPoe,
  isActive,
  portConnector,
  portIssues,
  POE_CLASSES,
  rackLinkAt,
  needsPoe,
  addRackDevice,
  createRack,
  disciplineOf,
  linkPort,
  poeReport,
  proposeCabling,
  removeRackDevice,
  setLowVoltageSettings,
  unlinkPort,
  updateRack,
  updateRackDevice,
} from '@ed/lowvoltage';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { autoCtx, ids, useProjectStore } from '../store';
import { deviceCaption } from '../proposalText';
import { speedText } from '../bomView';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { NetworkLinks, issueText } from './NetworkLinks';
import { RackCheck, RackDocs } from './RackCheck';
import { VlanPlan } from './VlanPlan';
import { WifiCoverage } from './WifiCoverage';
import { cableKey, metres, useCables } from './routing';

/** Nabídka typů kabelů (obecné názvy, ne normové hodnoty; Q69 – vybírá uživatel, lze psát vlastní). */
import { cableOptions } from '../networkCables';
import { refusalOf } from '../refusal';
import { ProductChange } from './ProductChange';
import { ProductPickerButton } from './ProductPickerButton';
import { Action } from '../ui/controls';
import { FormNumber } from '../ui/number-field';
/** Výchozí výška nového racku, U (běžná nástěnná skříň; upraví uživatel). */
const NEW_RACK_U = 12;
/** Výška 1 U v čelním pohledu, px. */
const U_PX = 22;
const FRONT_W = 300;

/**
 * Pohled Rack (v2 S2): nastavení slaboproudu, datové rozvaděče s čelním pohledem 19″, porty
 * patch panelů a rozbočovačů, návrh kabeláže do hvězdy a PoE rozpočet switchů.
 */
export function RackView() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const itemOf = (c: string) => byCode.get(c) ?? null;
  const racks = Object.values(p.racks).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  const rackDevicesWithout = Object.values(p.devices).filter(
    (d) =>
      byCode.get(d.catalogCode)?.category === 'rack' && !racks.some((r) => r.deviceId === d.id),
  );
  const nextLabel = () => {
    let n = 1;
    while (racks.some((r) => r.label === `DR${n}`)) n++;
    return `DR${n}`;
  };
  const poe = useMemo(() => poeReport(p, (c) => byCode.get(c) ?? null), [p, byCode]);
  const lvCount = Object.values(p.devices).filter((d) => {
    const c = itemOf(d.catalogCode)?.category;
    return !!c && disciplineOf(c) === 'lowVoltage';
  }).length;

  return (
    <div className="knx-view rack-view" data-testid="rack-view">
      <section className="knx-line" data-testid="rack-settings">
        <h3>{t('rack.settings')}</h3>
        <div className="knx-line-fields">
          <SelectField
            label={t('rack.assignment.title')}
            value={p.lowVoltage.rackAssignment}
            testId="rack-assignment"
            options={(['perFloor', 'single'] as const).map((v) => [v, t(`rack.assignment.${v}`)])}
            onChange={(v) =>
              dispatch(setLowVoltageSettings({ rackAssignment: v as 'single' | 'perFloor' }))
            }
          />
          <CableTypeField
            label={t('rack.dataCable')}
            value={p.lowVoltage.dataCableType}
            options={cableOptions(p, 'data')}
            testId="rack-data-cable"
            type="data"
            onCommit={(v) => dispatch(setLowVoltageSettings({ dataCableType: v }))}
          />
          <CableTypeField
            label={t('rack.coaxCable')}
            value={p.lowVoltage.coaxCableType}
            options={cableOptions(p, 'coax')}
            testId="rack-coax-cable"
            type="coax"
            onCommit={(v) => dispatch(setLowVoltageSettings({ coaxCableType: v }))}
          />
        </div>
        <p className="hint">{t('rack.cableTypeHint')}</p>
      </section>

      {racks.length === 0 && rackDevicesWithout.length === 0 && (
        <p className="hint" data-testid="rack-empty">
          {t('rack.empty')}
        </p>
      )}
      <datalist id="rack-sizes">
        {[4, 6, 9, 12, 15, 18, 22, 24, 27, 32, 36, 42, 45, 47].map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {rackDevicesWithout.map((d) => (
        <NewRack
          key={d.id}
          deviceId={d.id}
          name={deviceCaption(p, d.id, byCode, new Map()) + ' · ' + p.floors[d.floorId]?.name}
          label={nextLabel()}
        />
      ))}
      {racks.map((r) => (
        <RackCard key={r.id} rackId={r.id} />
      ))}

      <NetworkLinks />
      {(racks.length > 0 || lvCount > 0) && <VlanPlan />}
      <WifiCoverage />
      <RackDocs />

      {lvCount > 0 && <CablingProposal />}

      {poe.length > 0 && (
        <section className="knx-line" data-testid="rack-poe">
          <h3>{t('rack.poe.title')}</h3>
          <table className="knx-ga">
            <thead>
              <tr>
                <th>{t('rack.poe.switch')}</th>
                <th>{t('rack.poe.devices')}</th>
                <th>{t('rack.poe.demand')}</th>
                <th>{t('rack.poe.budget')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {poe.map((row) => (
                <tr key={row.switchId} data-testid="rack-poe-row">
                  <td>{row.label}</td>
                  <td>{row.devices}</td>
                  <td>{row.demandW === null ? '?' : `${row.demandW} W`}</td>
                  <td>{row.budgetW === null ? '?' : `${row.budgetW} W`}</td>
                  <td className={row.over ? 'warn' : ''} data-testid="rack-poe-state">
                    {row.missingPorts && (
                      <strong>Chybí PoE na portech {row.missingPorts.join(', ')} · </strong>
                    )}
                    {t(
                      row.over === null
                        ? 'rack.poe.unknown'
                        : row.over
                          ? 'rack.poe.over'
                          : 'rack.poe.ok',
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

/** Typ kabelu: nabídka obecných názvů nebo vlastní text; prázdné = nezvoleno. */
function CableTypeField(props: {
  label: string;
  value: string | null;
  options: string[];
  testId: string;
  type: 'data' | 'coax';
  onCommit: (v: string | null) => void;
}) {
  const { t } = useTranslation();
  const listId = `${props.testId}-list`;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? props.value ?? '';
  const commit = () => {
    if (draft === null) return;
    const v = draft.trim() || null;
    setDraft(null);
    if (v !== props.value) props.onCommit(v);
  };
  return (
    <div className="field rack-cable-type">
      <label>
        <span>{props.label}</span>
        <input
          list={listId}
          data-testid={props.testId}
          value={shown}
          placeholder={t('rack.notChosen')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        <datalist id={listId}>
          {props.options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      </label>
      <ProductPickerButton
        place={`cable/${props.type}`}
        testId={`${props.testId}-pick`}
        title={props.label}
        limit={t('picker.limitKind', { kind: t(`picker.cable.${props.type}`) })}
        accept={(r) => r.group === `picker.cable.${props.type}`}
        current={null}
        action={(r) => ({
          label: t('picker.pickCable'),
          reason: r.name === props.value ? t('picker.already') : undefined,
          effect: <p className="hint">{t('picker.pickCableEffect')}</p>,
          run: () => props.onCommit(r.name),
        })}
      >
        {t('picker.openCable')}
      </ProductPickerButton>
    </div>
  );
}

function NewRack({ deviceId, name, label }: { deviceId: Id; name: string; label: string }) {
  const dispatch = useProjectStore((s) => s.dispatch);
  const { t } = useTranslation();
  return (
    <form
      className="knx-line knx-line-fields rack-new"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        dispatch(
          createRack({
            deviceId,
            label,
            heightU: Number(form.get('height')),
            widthMm: Number(form.get('width')) || null,
            depthMm: Number(form.get('depth')) || null,
          }),
        );
      }}
    >
      <strong>{name}</strong>
      <FormNumber
        name="height"
        label="Výška (U)"
        required
        integer
        min={1}
        testId="rack-new-height"
        defaultValue={NEW_RACK_U}
        list="rack-sizes"
      />
      <FormNumber name="width" label="Šířka (mm)" above={0} placeholder="např. 600" />
      <FormNumber name="depth" label="Hloubka (mm)" above={0} placeholder="např. 800" />
      <button data-testid="rack-create">{t('rack.create')}</button>
    </form>
  );
}
function SwitchPorts({ id }: { id: Id }) {
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const { t } = useTranslation();
  const sw = p.rackDevices[id]!;
  const uplinks = Object.values(p.rackLinks).filter((l) =>
    [l.a, l.b].some((e) => e.rackDeviceId === id),
  ).length;
  const links = new Map(
    Object.values(p.portLinks)
      .filter((l) => l.switchDeviceId === id)
      .map((l) => [l.switchPort, l]),
  );
  const speeds = [10, 100, 1000, 2500, 5000, 10000, 25000, 40000, 50000, 100000];
  return (
    <div className="switch-ports">
      <table className="knx-ga" data-testid="switch-ports">
        <caption>
          {sw.label} · {sw.modelCode ?? 'Porty switche'} · {sw.ports - links.size - uplinks} volných
          z {sw.ports}
        </caption>
        <thead>
          <tr>
            <th>Port</th>
            <th>Konektor</th>
            <th>PoE</th>
            <th>Rychlost</th>
            <th>Připojený prvek</th>
            <th>Přepojit na port</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: sw.ports }, (_, i) => {
            const port = i + 1,
              info = switchPortAt(sw, i),
              link = links.get(i),
              d = link && p.devices[link.deviceId],
              item = d ? (byCode.get(d.catalogCode) ?? null) : null,
              uplink = rackLinkAt(p, id, i),
              peer = uplink && (uplink.a.rackDeviceId === id ? uplink.b : uplink.a),
              speedIssues = d ? portIssues(item, info) : [];
            const change = (v: Partial<typeof info>) =>
              dispatch(updateRackDevice({ id, switchPort: { port, ...v } }));
            return (
              <tr key={port} data-entity={link?.deviceId}>
                <td>{port}</td>
                <td>
                  <select
                    disabled={sw.locked || !!link || !!uplink}
                    title={link || uplink ? 'Nejprve přepoj kabel.' : undefined}
                    aria-label={'Konektor portu ' + port}
                    value={info.sfp ? 'SFP' : 'RJ45'}
                    onChange={(e) => change({ sfp: e.target.value === 'SFP' })}
                  >
                    <option>RJ45</option>
                    <option value="SFP">{info.sfp ? portConnector(info) : 'SFP'}</option>
                  </select>
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={'PoE portu ' + port}
                    disabled={sw.locked || info.sfp}
                    checked={info.poe}
                    onChange={(e) => change({ poe: e.target.checked })}
                  />
                  {info.poe && (
                    <select
                      disabled={sw.locked}
                      aria-label={'Výkon PoE portu ' + port}
                      value={info.poeW ?? ''}
                      onChange={(e) => change({ poeW: Number(e.target.value) || null })}
                    >
                      <option value="">? W</option>
                      {info.poeW && !POE_CLASSES.some((c) => c.portW === info.poeW) && (
                        <option value={info.poeW}>{info.poeW.toLocaleString('cs-CZ')} W</option>
                      )}
                      {POE_CLASSES.map((c) => (
                        <option key={c.portW} value={c.portW}>
                          {c.name} · {c.portW.toLocaleString('cs-CZ')} W
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td>
                  <select
                    disabled={sw.locked}
                    aria-label={'Rychlost portu ' + port}
                    value={info.speedMbps ?? ''}
                    onChange={(e) => change({ speedMbps: Number(e.target.value) || null })}
                  >
                    <option value="">Neuvedena</option>
                    {Array.from(new Set(info.speedMbps ? [...speeds, info.speedMbps] : speeds)).map(
                      (n) => (
                        <option key={n} value={n}>
                          {speedText(n)}
                        </option>
                      ),
                    )}
                  </select>
                </td>
                <td>
                  {d
                    ? d.label || item?.name || d.catalogCode
                    : peer
                      ? `${p.racks[p.rackDevices[peer.rackDeviceId]!.rackId]?.label}/${p.rackDevices[peer.rackDeviceId]!.label} · ${t('network.port', { n: peer.port + 1 })}`
                      : 'Volný'}
                  {speedIssues.map((x) => (
                    <strong key={x.code} className="rack-findings">
                      {' · ' + issueText(t, x)}
                    </strong>
                  ))}
                  {needsPoe(item) && !info.poe && (
                    <strong className="rack-findings"> · Chybí PoE</strong>
                  )}
                </td>
                <td>
                  {link && (
                    <select
                      disabled={sw.locked || d?.locked}
                      aria-label={'Přepojit z portu ' + port}
                      value={i}
                      onChange={(e) =>
                        dispatch(
                          linkPort({
                            deviceId: link.deviceId,
                            port: link.port,
                            kind: link.kind,
                            rackDeviceId: link.rackDeviceId,
                            rackPort: link.rackPort,
                            switchDeviceId: id,
                            switchPort: Number(e.target.value),
                          }),
                        )
                      }
                    >
                      {Array.from({ length: sw.ports }, (_, k) => {
                        const target = switchPortAt(sw, k);
                        return k !== i &&
                          (target.sfp ||
                            links.has(k) ||
                            rackLinkAt(p, id, k) ||
                            (needsPoe(item) && !target.poe)) ? null : (
                          <option key={k} value={k}>
                            {k + 1}
                            {target.poe ? ' · PoE' : ''}
                          </option>
                        );
                      })}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RackCard(props: { rackId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [selected, setSelected] = useState<Id | null>(() => {
    // příchod z výkresu: rovnou switch, do kterého prvek vede
    const target = useNavStore.getState().target;
    const link = Object.values(p.portLinks).find((l) => l.deviceId === target);
    const id = link?.switchDeviceId ?? null;
    return id && p.rackDevices[id]?.rackId === props.rackId ? id : null;
  });
  const [kind, setKind] = useState<RackDeviceKind>('patchPanel');
  const models = rackModels(p).filter((m) => m.kind === kind);
  const rack = p.racks[props.rackId];
  if (!rack) return null;
  const devs = Object.values(p.rackDevices)
    .filter((x) => x.rackId === rack.id)
    .sort((a, b) => a.positionU - b.positionU);
  const sel = selected ? p.rackDevices[selected] : undefined;
  const linkedPorts = (id: Id) =>
    new Set([
      ...Object.values(p.rackLinks).flatMap((l) =>
        [l.a, l.b].flatMap((e) => (e.rackDeviceId === id ? [e.port] : [])),
      ),
      ...Object.values(p.portLinks).flatMap((l) =>
        l.rackDeviceId === id
          ? [l.rackPort]
          : l.switchDeviceId === id && l.switchPort !== null
            ? [l.switchPort]
            : [],
      ),
    ]);
  const floorsAll = rack.floorIds === null;
  return (
    <section className="knx-line rack-card" data-testid="rack-card">
      <h3>
        {rack.label} · {t('rack.heightU', { u: rack.heightU })} · volno{' '}
        {rack.heightU - devs.reduce((sum, d) => sum + d.heightU, 0)} U
      </h3>
      <div className="knx-line-fields">
        <TextField
          label={t('rack.label')}
          value={rack.label}
          testId="rack-label"
          onCommit={(v) => dispatch(updateRack({ id: rack.id, label: v }))}
        />
        <NumberField
          label={t('rack.height')}
          value={rack.heightU}
          testId="rack-height"
          onCommit={(v) => dispatch(updateRack({ id: rack.id, heightU: v }))}
        />
        <OptionalNumberField
          label="Šířka (mm)"
          value={rack.widthMm ?? null}
          testId="rack-width"
          onCommit={(widthMm) => dispatch(updateRack({ id: rack.id, widthMm }))}
        />
        <OptionalNumberField
          label="Hloubka (mm)"
          value={rack.depthMm}
          testId="rack-depth"
          onCommit={(depthMm) => dispatch(updateRack({ id: rack.id, depthMm }))}
        />
        <fieldset className="rack-floors">
          <legend>{t('rack.floors')}</legend>
          <label className="check">
            <input
              type="checkbox"
              checked={floorsAll}
              onChange={(e) =>
                dispatch(
                  updateRack({
                    id: rack.id,
                    floorIds: e.target.checked ? null : [p.devices[rack.deviceId]!.floorId],
                  }),
                )
              }
            />
            {t('rack.floorsAll')}
          </label>
          {!floorsAll &&
            p.floorOrder.map((f) => (
              <label className="check" key={f}>
                <input
                  type="checkbox"
                  checked={rack.floorIds!.includes(f)}
                  onChange={(e) =>
                    dispatch(
                      updateRack({
                        id: rack.id,
                        floorIds: e.target.checked
                          ? [...rack.floorIds!, f]
                          : rack.floorIds!.filter((x) => x !== f),
                      }),
                    )
                  }
                />
                {p.floors[f]?.name}
              </label>
            ))}
        </fieldset>
      </div>
      <div className="rack-body">
        <svg
          className="rack-front"
          data-testid="rack-front"
          width={FRONT_W + 40}
          height={rack.heightU * U_PX + 8}
          role="img"
          aria-label={t('rack.front')}
        >
          <rect
            x={28}
            y={2}
            width={FRONT_W + 8}
            height={rack.heightU * U_PX + 4}
            className="rack-frame"
          />
          {Array.from({ length: rack.heightU }, (_, i) => (
            <g key={i}>
              <text x={22} y={4 + i * U_PX + U_PX * 0.68} className="rack-u" textAnchor="end">
                {i + 1}
              </text>
              <line
                x1={32}
                x2={FRONT_W + 32}
                y1={4 + (i + 1) * U_PX}
                y2={4 + (i + 1) * U_PX}
                className="rack-grid"
              />
            </g>
          ))}
          {devs.map((d) => {
            const y = 4 + (d.positionU - 1) * U_PX;
            const h = d.heightU * U_PX;
            const used = linkedPorts(d.id);
            const per = Math.max(
              1,
              Math.ceil(d.ports / Math.max(1, d.heightU * (d.ports > 24 ? 2 : 1))),
            );
            const cell = Math.min(10, (FRONT_W - 70) / Math.max(1, per));
            return (
              <g
                key={d.id}
                data-testid="rack-device"
                data-kind={d.kind}
                className={`rack-dev rack-dev-${d.kind}${selected === d.id ? ' selected' : ''}`}
                onClick={() => setSelected(d.id)}
              >
                <rect x={34} y={y + 1} width={FRONT_W - 4} height={h - 2} rx={2} />
                <text x={40} y={y + U_PX * 0.68} className="rack-dev-label">
                  {d.label}
                </text>
                {Array.from({ length: d.ports }, (_, i) => {
                  const row = Math.floor(i / per);
                  const col = i % per;
                  return (
                    <rect
                      key={i}
                      x={100 + col * cell}
                      y={y + 4 + row * (U_PX / 2)}
                      width={cell - 2}
                      height={U_PX / 2 - 4}
                      className={
                        'rack-port' +
                        (used.has(i) ? ' used' : '') +
                        (isActive(d)
                          ? switchPortAt(d, i).sfp
                            ? ' sfp'
                            : switchPortAt(d, i).poe
                              ? ' poe'
                              : ''
                          : '')
                      }
                    />
                  );
                })}
              </g>
            );
          })}
        </svg>
        <div className="rack-side">
          <div className="knx-line-fields">
            <SelectField
              label={t('rack.addKind')}
              value={kind}
              testId="rack-add-kind"
              options={RACK_DEVICE_KINDS.map((k) => [k, t(`rack.kind.${k}`)])}
              onChange={(v) => setKind(v as RackDeviceKind)}
            />
            <ProductPickerButton
              key={kind}
              place={`rack/${kind}`}
              testId="rack-model"
              title={t('picker.titleRack', { rack: rack.label })}
              limit={t('picker.limitKind', { kind: t(`rack.kind.${kind}`) })}
              accept={(r) => models.some((m) => m.code === r.code)}
              action={(r) => ({
                label: t('picker.insertRack', { rack: rack.label }),
                effect: <p className="hint">{t('picker.insertRackEffect')}</p>,
                run: () => dispatch(addRackDevice({ rackId: rack.id, kind, modelCode: r.code })),
              })}
            >
              {t('picker.openRack')}
            </ProductPickerButton>
            <button
              data-testid="rack-add-device"
              onClick={() =>
                dispatch(
                  addRackDevice({
                    rackId: rack.id,
                    kind,
                    ports: kind === 'patchPanel' || kind === 'switch' ? 24 : 0,
                  }),
                )
              }
            >
              {t('rack.addPlain')}
            </button>
          </div>
          {sel && <RackDeviceProps id={sel.id} onRemoved={() => setSelected(null)} />}
        </div>
      </div>
      {devs.length > 0 && <RackCheck rackId={rack.id} />}
      {sel && isActive(sel) && <SwitchPorts id={sel.id} />}
      {devs
        .filter((d) => d.kind === 'patchPanel' || d.kind === 'tvSplitter')
        .map((d) => (
          <PortTable key={d.id} rackDeviceId={d.id} />
        ))}
    </section>
  );
}

/** Výměna modelu přístroje v racku; co by zapojení porušilo, vysvětlí předem. */
function RackModel({ d }: { d: RackDevice }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const models = rackModels(p).filter((m) => m.kind === d.kind);
  if (!models.length && !d.modelCode) return null;
  return (
    <div className="row">
      <ProductPickerButton
        key={d.id}
        place={`rack/${d.kind}`}
        testId="rack-device-model"
        title={t('picker.titleReplace', { label: d.label })}
        limit={t('picker.limitKind', { kind: t(`rack.kind.${d.kind}`) })}
        disabled={d.locked}
        current={d.modelCode ?? null}
        accept={(r) => models.some((m) => m.code === r.code)}
        action={(r) => {
          const command = setRackDeviceModel({ id: d.id, modelCode: r.code });
          const reason = r.code === d.modelCode ? t('picker.already') : refusalOf(p, command);
          return {
            label: t(d.modelCode ? 'picker.replace' : 'picker.assign', { label: d.label }),
            reason,
            effect: !reason && (
              <ProductChange code={d.modelCode} next={r} kept={[t('picker.rackKept')]} />
            ),
            run: () => dispatch(command),
          };
        }}
      >
        {t(d.modelCode ? 'dinProduct.replace' : 'dinProduct.choose')}
      </ProductPickerButton>
      {d.modelCode && (
        <Action
          small
          kind="quiet"
          disabled={d.locked}
          data-testid="rack-model-clear"
          onClick={() => dispatch(setRackDeviceModel({ id: d.id, modelCode: null }))}
        >
          {t('dinProduct.clear')}
        </Action>
      )}
    </div>
  );
}

function RackDeviceProps(props: { id: Id; onRemoved: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const d = p.rackDevices[props.id];
  if (!d) return null;
  const model = rackModels(p).find((m) => m.code === d.modelCode);
  return (
    <fieldset className="rack-device-props" data-testid="rack-device-props">
      <SelectionHead
        of={null}
        kind={t(`rack.kind.${d.kind}`)}
        title={d.label}
        detail={d.modelCode && <p className="meta">{d.modelCode}</p>}
        place={p.racks[d.rackId]?.label ?? ''}
        locked={d.locked}
        origin={d.origin}
      />
      <RackModel d={d} />
      <TextField
        label={t('rack.label')}
        value={d.label}
        onCommit={(v) => dispatch(updateRackDevice({ id: d.id, label: v }))}
      />
      <NumberField
        label={t('rack.position')}
        value={d.positionU}
        testId="rack-device-position"
        onCommit={(v) => dispatch(updateRackDevice({ id: d.id, positionU: v }))}
      />
      <NumberField
        label={t('rack.deviceHeight')}
        value={d.heightU}
        onCommit={(v) => dispatch(updateRackDevice({ id: d.id, heightU: v }))}
      />
      <NumberField
        label={t('rack.ports')}
        value={d.ports}
        testId="rack-device-ports"
        onCommit={(v) => dispatch(updateRackDevice({ id: d.id, ports: v }))}
      />
      <OptionalNumberField
        label={t('rack.deviceDepth')}
        value={d.depthMm ?? model?.depthMm ?? null}
        testId="rack-device-depth"
        onCommit={(v) => dispatch(updateRackDevice({ id: d.id, depthMm: v }))}
      />
      <OptionalNumberField
        label={t('rack.devicePower')}
        value={d.powerW ?? model?.powerW ?? null}
        testId="rack-device-power"
        onCommit={(v) => dispatch(updateRackDevice({ id: d.id, powerW: v }))}
      />
      {d.kind === 'nvr' && (
        <>
          <OptionalNumberField
            label={t('rack.drives') + (model?.driveBays ? ` (max. ${model.driveBays})` : '')}
            value={d.drives?.count ?? null}
            testId="rack-device-drives"
            onCommit={(count) =>
              dispatch(
                updateRackDevice({
                  id: d.id,
                  drives: count ? { count, capacityTb: d.drives?.capacityTb ?? null } : null,
                }),
              )
            }
          />
          {d.drives && (
            <OptionalNumberField
              label={t('rack.driveSize')}
              value={d.drives.capacityTb}
              testId="rack-device-drive-size"
              onCommit={(capacityTb) =>
                dispatch(
                  updateRackDevice({ id: d.id, drives: { count: d.drives!.count, capacityTb } }),
                )
              }
            />
          )}
        </>
      )}
      {canPoe(d) && (
        <>
          <label className="check">
            <input
              type="checkbox"
              disabled={
                d.locked || d.ports === 0 || d.portSettings?.filter((x) => x.sfp).length === d.ports
              }
              checked={
                Array.from({ length: d.ports }, (_, i) => switchPortAt(d, i)).every(
                  (x) => x.sfp || x.poe,
                ) && hasPoe(d)
              }
              data-testid="rack-device-poe"
              onChange={(e) => dispatch(updateRackDevice({ id: d.id, poe: e.target.checked }))}
            />
            PoE na všech RJ45
          </label>
          {hasPoe(d) && (
            <OptionalNumberField
              label={t('rack.poe.budgetW')}
              value={d.poeBudgetW}
              testId="rack-device-budget"
              onCommit={(v) => dispatch(updateRackDevice({ id: d.id, poeBudgetW: v }))}
            />
          )}
        </>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={d.locked}
          onChange={(e) => dispatch(updateRackDevice({ id: d.id, locked: e.target.checked }))}
        />
        {t('rack.locked')}
      </label>
      <Action
        kind="danger"
        data-testid="rack-device-remove"
        onClick={() => {
          dispatch(removeRackDevice({ id: d.id }));
          props.onRemoved();
        }}
      >
        {t('rack.remove')}
      </Action>
    </fieldset>
  );
}

/** Porty patch panelu / rozbočovače: port → prvek, port switche, kabel (délka a nálezy). */
function PortTable(props: { rackDeviceId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const cables = useCables();
  const d = p.rackDevices[props.rackDeviceId];
  if (!d || d.ports === 0) return null;
  const rack = p.racks[d.rackId]!;
  const byPort = new Map(
    Object.values(p.portLinks)
      .filter((l) => l.rackDeviceId === d.id)
      .map((l) => [l.rackPort, l]),
  );
  return (
    <table className="knx-ga rack-ports" data-testid="rack-ports">
      <caption>
        {rack.label}/{d.label} · {t(`rack.kind.${d.kind}`)}
      </caption>
      <thead>
        <tr>
          <th>{t('rack.port')}</th>
          <th>{t('rack.portDevice')}</th>
          {d.kind === 'patchPanel' && <th>{t('rack.switchPort')}</th>}
          <th>{t('rack.cable')}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: d.ports }, (_, i) => {
          const l = byPort.get(i);
          if (!l) return null;
          const sw = l.switchDeviceId ? p.rackDevices[l.switchDeviceId] : undefined;
          const c = cables.byKey.get(cableKey(l.deviceId, l.kind, l.port));
          const findings = (c?.findings ?? []).filter((f) => f !== 'reservesMissing');
          return (
            <tr
              key={i}
              data-testid="rack-port-row"
              data-entity={l.deviceId}
              className={l.origin === 'manual' ? 'manual' : ''}
            >
              <td>
                <select
                  aria-label={t('rack.port')}
                  data-testid="rack-port-select"
                  value={i}
                  onChange={(e) =>
                    dispatch(
                      linkPort({
                        deviceId: l.deviceId,
                        kind: l.kind,
                        port: l.port,
                        rackDeviceId: d.id,
                        rackPort: Number(e.target.value),
                        switchDeviceId: l.switchDeviceId,
                        switchPort: l.switchPort,
                      }),
                    )
                  }
                >
                  {Array.from({ length: d.ports }, (_, k) => k)
                    .filter((k) => k === i || !byPort.has(k))
                    .map((k) => (
                      <option key={k} value={k}>
                        {String(k + 1).padStart(2, '0')}
                      </option>
                    ))}
                </select>
              </td>
              <td>
                {deviceCaption(p, l.deviceId, byCode, labels)}
                {(() => {
                  const n = byCode.get(p.devices[l.deviceId]?.catalogCode ?? '');
                  const count =
                    l.kind === 'data' ? n?.lowVoltage?.dataPorts : n?.lowVoltage?.coaxPorts;
                  return (count ?? 1) > 1 ? ` · ${t('rack.devicePort', { n: l.port + 1 })}` : '';
                })()}
              </td>
              {d.kind === 'patchPanel' && (
                <td>{sw && l.switchPort !== null ? `${sw.label}.${l.switchPort + 1}` : '–'}</td>
              )}
              <td>
                {c?.lengthMm != null ? metres(c.lengthMm) : t('cable.status.noRoute')}
                {findings.length > 0 && (
                  <details className="rack-findings" data-testid="rack-port-findings">
                    <summary>⚠ {t('rack.findings', { count: findings.length })}</summary>
                    <ul>
                      {findings.map((f) => (
                        <li key={f}>{t(`cable.finding.${f}`)}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </td>
              <td>
                {l.locked && <span className="meta">{t('rack.manual')} </span>}
                <button
                  className="linklike"
                  data-testid="rack-port-unlink"
                  onClick={() =>
                    dispatch(unlinkPort({ deviceId: l.deviceId, kind: l.kind, port: l.port }))
                  }
                >
                  {t('rack.unlink')}
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Návrh kabeláže: souhrn změn, upozornění a „Použít“ jako jeden krok zpět. */
function CablingProposal() {
  const { t } = useTranslation();
  const { project: p, batch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const [open, setOpen] = useState(false);
  const proposal = useMemo(
    () => (open ? proposeCabling(p, { itemOf: (c) => byCode.get(c) ?? null, ids }) : null),
    [open, p, byCode],
  );
  const text = (c: CablingChange) => {
    switch (c.kind) {
      case 'addRackDevice': {
        const d = proposal!.preview.rackDevices[c.id];
        return t('cabling.change.add', {
          label: `${proposal!.preview.racks[c.rackId]?.label}/${d?.label ?? '?'}`,
          kind: t(`rack.kind.${c.rdKind}`),
          ports: c.ports,
        });
      }
      case 'switchPoe':
        return t('cabling.change.poe', { label: c.label });
      case 'unlink':
        return t('cabling.change.unlink', { device: deviceCaption(p, c.deviceId, byCode, labels) });
      case 'link': {
        const rd = proposal!.preview.rackDevices[c.rackDeviceId];
        const rack = rd ? proposal!.preview.racks[rd.rackId] : undefined;
        return t('cabling.change.link', {
          device: deviceCaption(p, c.deviceId, byCode, labels),
          port: `${rack?.label}/${rd?.label}.${String(c.rackPort + 1).padStart(2, '0')}`,
        });
      }
    }
  };
  return (
    <section className="knx-line" data-testid="cabling">
      <h3>{t('cabling.title')}</h3>
      {!open ? (
        <button data-testid="cabling-propose" onClick={() => setOpen(true)}>
          {t('cabling.propose')}
        </button>
      ) : (
        proposal && (
          <>
            {proposal.warnings.length > 0 && (
              <ul className="proposal-warnings">
                {proposal.warnings.map((w) => (
                  <li key={w.code + JSON.stringify(w.params)} data-code={w.code}>
                    {t(`cabling.warning.${w.code}`, w.params)}
                  </li>
                ))}
              </ul>
            )}
            {proposal.changes.length === 0 ? (
              <p className="hint" data-testid="cabling-nothing">
                {t('cabling.nothing')}
              </p>
            ) : (
              <ul className="knx-members" data-testid="cabling-changes">
                {proposal.changes.map((c, i) => (
                  <li key={i}>{text(c)}</li>
                ))}
              </ul>
            )}
            <div className="knx-line-fields">
              <button
                data-testid="cabling-apply"
                disabled={proposal.commands.length === 0}
                onClick={() => {
                  batch(proposal.commands, t('cabling.batch'), autoCtx);
                  setOpen(false);
                }}
              >
                {t('cabling.apply', { count: proposal.changes.length })}
              </button>
              <button onClick={() => setOpen(false)}>{t('cabling.cancel')}</button>
            </div>
          </>
        )
      )}
    </section>
  );
}
