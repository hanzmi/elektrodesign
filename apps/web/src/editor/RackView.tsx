import { type Id, RACK_DEVICE_KINDS, type RackDeviceKind } from '@ed/core';
import {
  type CablingChange,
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
import { deviceCaption } from './ConnectPopover';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { cableKey, metres, useCables } from './routing';

/** Nabídka typů kabelů (obecné názvy, ne normové hodnoty; Q69 – vybírá uživatel, lze psát vlastní). */
const DATA_CABLE_TYPES = ['U/UTP Cat5e', 'U/UTP Cat6', 'U/FTP Cat6A', 'S/FTP Cat7'];
const COAX_CABLE_TYPES = ['koax 75 Ω'];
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
            options={DATA_CABLE_TYPES}
            testId="rack-data-cable"
            onCommit={(v) => dispatch(setLowVoltageSettings({ dataCableType: v }))}
          />
          <CableTypeField
            label={t('rack.coaxCable')}
            value={p.lowVoltage.coaxCableType}
            options={COAX_CABLE_TYPES}
            testId="rack-coax-cable"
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
      {rackDevicesWithout.map((d) => (
        <p key={d.id} className="knx-line">
          {deviceCaption(p, d.id, byCode, new Map())} · {p.floors[d.floorId]?.name}{' '}
          <button
            data-testid="rack-create"
            onClick={() =>
              dispatch(createRack({ deviceId: d.id, label: nextLabel(), heightU: NEW_RACK_U }))
            }
          >
            {t('rack.create')}
          </button>
        </p>
      ))}

      {racks.map((r) => (
        <RackCard key={r.id} rackId={r.id} />
      ))}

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
    <label className="field rack-cable-type">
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
  );
}

function RackCard(props: { rackId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [selected, setSelected] = useState<Id | null>(null);
  const [kind, setKind] = useState<RackDeviceKind>('patchPanel');
  const rack = p.racks[props.rackId];
  if (!rack) return null;
  const devs = Object.values(p.rackDevices)
    .filter((x) => x.rackId === rack.id)
    .sort((a, b) => a.positionU - b.positionU);
  const sel = selected ? p.rackDevices[selected] : undefined;
  const linkedPorts = (id: Id) =>
    new Set(
      Object.values(p.portLinks).flatMap((l) =>
        l.rackDeviceId === id
          ? [l.rackPort]
          : l.switchDeviceId === id && l.switchPort !== null
            ? [l.switchPort]
            : [],
      ),
    );
  const floorsAll = rack.floorIds === null;
  return (
    <section className="knx-line rack-card" data-testid="rack-card">
      <h3>
        {rack.label} · {t('rack.heightU', { u: rack.heightU })}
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
                      className={used.has(i) ? 'rack-port used' : 'rack-port'}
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
              {t('rack.add')}
            </button>
          </div>
          {sel && <RackDeviceProps id={sel.id} onRemoved={() => setSelected(null)} />}
        </div>
      </div>
      {devs
        .filter((d) => d.kind === 'patchPanel' || d.kind === 'tvSplitter')
        .map((d) => (
          <PortTable key={d.id} rackDeviceId={d.id} />
        ))}
    </section>
  );
}

function RackDeviceProps(props: { id: Id; onRemoved: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const d = p.rackDevices[props.id];
  if (!d) return null;
  return (
    <fieldset className="rack-device-props" data-testid="rack-device-props">
      <legend>
        {d.label} · {t(`rack.kind.${d.kind}`)}
        {d.origin === 'auto' && <span className="meta"> · {t('rack.auto')}</span>}
      </legend>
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
      {d.kind === 'switch' && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={d.poe}
              data-testid="rack-device-poe"
              onChange={(e) => dispatch(updateRackDevice({ id: d.id, poe: e.target.checked }))}
            />
            {t('rack.poe.has')}
          </label>
          {d.poe && (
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
      <button
        data-testid="rack-device-remove"
        onClick={() => {
          dispatch(removeRackDevice({ id: d.id }));
          props.onRemoved();
        }}
      >
        {t('rack.remove')}
      </button>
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
