import { selectRack, useNavStore } from '../navigate';
import { SelectionHead } from './SelectionCard';
import { type Id, RACK_DEVICE_KINDS, type RackDevice, type RackDeviceKind } from '@ed/core';
import {
  type CablingChange,
  switchPortAt,
  rackModels,
  setRackDeviceModel,
  hasPoe,
  occupiedU,
  canPoe,
  isActive,
  addRackDevice,
  firstFreeU,
  rackRefusal,
  rackSpace,
  createRack,
  disciplineOf,
  poeReport,
  proposeCabling,
  removeRackDevice,
  setLowVoltageSettings,
  updateRack,
  updateRackDevice,
} from '@ed/lowvoltage';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { autoCtx, ids, useProjectStore } from '../store';
import { deviceCaption } from '../proposalText';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { NetworkEndpoints, NetworkOverview } from './NetworkEndpoints';
import { NetworkLinks } from './NetworkLinks';
import { RackCheck, RackDocs } from './RackCheck';
import { RackFront } from './RackFront';
import { PortTable, SwitchPorts } from './RackPorts';
import { VlanPlan } from './VlanPlan';
import { WifiCoverage } from './WifiCoverage';

/** Nabídka typů kabelů (obecné názvy, ne normové hodnoty; Q69 – vybírá uživatel, lze psát vlastní). */
import { cableOptions } from '../networkCables';
import { refusalOf } from '../refusal';
import { ProductChange } from './ProductChange';
import { ProductPickerButton } from './ProductPickerButton';
import { Action } from '../ui/controls';
import { FormNumber } from '../ui/number-field';
/** Výchozí výška nového racku, U (běžná nástěnná skříň; upraví uživatel). */
const NEW_RACK_U = 12;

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
      <NetworkOverview />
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
      <div id="net-racks">
        {racks.map((r) => (
          <RackCard key={r.id} rackId={r.id} />
        ))}
      </div>
      <NetworkEndpoints />

      <div id="net-links">
        <NetworkLinks />
      </div>
      <div id="net-vlan">{(racks.length > 0 || lvCount > 0) && <VlanPlan />}</div>
      <div id="net-wifi">
        <WifiCoverage />
      </div>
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
                      <strong>
                        {t('rack.poe.missingPorts', { list: row.missingPorts.join(', ') })} ·{' '}
                      </strong>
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
        label={t('rack.height')}
        required
        integer
        min={1}
        testId="rack-new-height"
        defaultValue={NEW_RACK_U}
        list="rack-sizes"
      />
      <FormNumber
        name="width"
        label={t('rack.width')}
        above={0}
        placeholder={t('rack.example', { n: 600 })}
      />
      <FormNumber
        name="depth"
        label={t('rack.deviceDepth')}
        above={0}
        placeholder={t('rack.example', { n: 800 })}
      />
      <button data-testid="rack-create">{t('rack.create')}</button>
    </form>
  );
}
function RackCard(props: { rackId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const selected = useNavStore((s) => s.rack.device);
  const [kind, setKind] = useState<RackDeviceKind>('patchPanel');
  const models = rackModels(p).filter((m) => m.kind === kind);
  const rack = p.racks[props.rackId];
  if (!rack) return null;
  const devs = Object.values(p.rackDevices)
    .filter((x) => x.rackId === rack.id)
    .sort((a, b) => a.positionU - b.positionU);
  const chosen = selected ? p.rackDevices[selected] : undefined;
  const sel = chosen?.rackId === rack.id ? chosen : undefined;
  const space = rackSpace(p, rack.id);
  const full = firstFreeU(p, rack.id, 1) === null;
  const floorsAll = rack.floorIds === null;
  return (
    <section className="knx-line rack-card" data-testid="rack-card" data-entity={rack.id}>
      <h3>
        {rack.label} · {t('rack.heightU', { u: rack.heightU })} ·{' '}
        {t('rack.freeU', { u: space.freeU })}
      </h3>
      <p className="meta" data-testid="rack-space">
        {space.free.length
          ? t('rack.freeAt', {
              list: space.free
                .map((x) => (x.from === x.to ? String(x.from) : `${x.from}–${x.to}`))
                .join(', '),
            })
          : t('rack.full')}
      </p>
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
          label={t('rack.width')}
          value={rack.widthMm ?? null}
          testId="rack-width"
          onCommit={(widthMm) => dispatch(updateRack({ id: rack.id, widthMm }))}
        />
        <OptionalNumberField
          label={t('rack.deviceDepth')}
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
        <RackFront rackId={rack.id} />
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
              action={(r) => {
                const command = addRackDevice({ rackId: rack.id, kind, modelCode: r.code });
                const reason = refusalOf(p, command);
                return {
                  label: t('picker.insertRack', { rack: rack.label }),
                  reason,
                  effect: !reason && <p className="hint">{t('picker.insertRackEffect')}</p>,
                  run: () => dispatch(command),
                };
              }}
            >
              {t('picker.openRack')}
            </ProductPickerButton>
            <Action
              data-testid="rack-add-device"
              reason={full ? t('rack.full') : undefined}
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
            </Action>
          </div>
          {sel && <RackDeviceProps id={sel.id} onRemoved={() => selectRack(null)} />}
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

/** Pozice v racku; obsazenou nejde vybrat a řekne kým. */
function RackPosition({ d }: { d: RackDevice }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const taken = occupiedU(p, d.rackId, d.id);
  const top = p.racks[d.rackId]!.heightU;
  return (
    <label className="field">
      <span>{t('rack.position')}</span>
      <select
        value={d.positionU}
        data-testid="rack-device-position"
        onChange={(e) =>
          dispatch(updateRackDevice({ id: d.id, positionU: Number(e.target.value) }))
        }
      >
        {Array.from({ length: top }, (_, i) => i + 1).map((u) => {
          const by = Array.from({ length: d.heightU }, (_, k) => taken.get(u + k)).find((x) => x);
          const refused = rackRefusal(p, d.rackId, u, d.heightU, d.id) !== null;
          return (
            <option key={u} value={u} disabled={refused}>
              {u}
              {by
                ? ` · ${t('rack.occupiedBy', { label: by })}`
                : refused
                  ? ` · ${t('rack.outside')}`
                  : ''}
            </option>
          );
        })}
      </select>
    </label>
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
      <RackPosition d={d} />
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
            {t('rack.poeAll')}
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
