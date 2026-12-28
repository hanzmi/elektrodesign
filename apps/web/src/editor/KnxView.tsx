import {
  type BusMemberRef,
  type Id,
  type ControlFunction,
  type ControlTarget,
  GROUP_ADDRESS_SCHEMES,
  type GroupAddressScheme,
} from '@ed/core';
import {
  busLineChain,
  busLineLengths,
  busLineReport,
  knxIndex,
  groupAddressCsv,
  groupAddressXml,
  gaDpt,
  parseGroupAddress,
  setBusLineOrder,
  setGroupAddress,
  setGroupAddressScheme,
  terminalLabel,
  updateBusLine,
} from '@ed/electrical';
import { loadBuiltinProfile } from '@ed/rules';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { downloadBytes } from '../file';
import { useProjectStore } from '../store';
import { deviceCaption, functionName } from '../proposalText';
import { useCircuitLabels } from './circuit-labels';
import { metres, useCables, useRoutingOptions } from './routing';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { KnxEtsImport } from './KnxEtsImport';
import { KnxFunctions } from './KnxFunctions';
import { KnxHandover } from './KnxHandover';
import { KnxPlanDialog } from './KnxPlanDialog';
import { KnxProductCheck } from './KnxProductCheck';
import { KnxSchemeEditor } from './KnxSchemeEditor';
import { KnxSimulation } from './KnxSimulation';

/**
 * Záložka KNX (M3b): linie s kontrolou počtu zařízení a odběru, účastníci s fyzickými adresami,
 * skupinové adresy (úprava adresu zamkne jako ruční), export pro ETS a načtení zpět (M8e).
 */
export function KnxView() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const profile = useMemo(() => loadBuiltinProfile(p.rulesProfile), [p.rulesProfile]);
  const report = useMemo(
    () => busLineReport(p, { itemOf: (c) => byCode.get(c) ?? null, profile }),
    [p, byCode, profile],
  );
  const cables = useCables();
  const routingOpts = useRoutingOptions();
  const lengths = useMemo(
    () => new Map(busLineLengths(p, routingOpts, cables.list).map((l) => [l.lineId, l])),
    [p, routingOpts, cables],
  );
  const memberText = (ref: BusMemberRef) => {
    if (ref.kind === 'device') return deviceCaption(p, ref.deviceId, byCode, labels);
    const pd = p.panelDevices[ref.panelDeviceId];
    const panel = pd ? p.panels[pd.panelId] : undefined;
    return pd ? `${panel?.label ?? '?'}/${pd.label} · ${t(`panelDevice.kind.${pd.kind}`)}` : '?';
  };
  const targetText = (tg: ControlTarget) =>
    tg.kind === 'device'
      ? deviceCaption(p, tg.deviceId, byCode, labels)
      : tg.kind === 'function'
        ? functionName(p, tg.functionId)
        : terminalLabel(p, { panelDeviceId: tg.panelDeviceId, channel: tg.channel });
  const knx = useMemo(() => knxIndex(p, (c) => byCode.get(c) ?? null), [p, byCode]);
  const keys = Object.values(p.controlLinks).filter((l) => l.binding);
  const missing = keys.filter((l) => !knx.addressFor(l));
  const gas = Object.values(p.groupAddresses)
    .map((g) => ({ g, a: parseGroupAddress(g.address) ?? [0, 0, 0] }))
    .sort((x, y) => x.a[0] - y.a[0] || x.a[1] - y.a[1] || x.a[2] - y.a[2]);

  return (
    <div className="knx-view" data-testid="knx-view">
      <section>
        <h3>{t('knx.title')}</h3>
        {report.length === 0 && <p className="hint">{t('knx.empty')}</p>}
        {report.map((r) => {
          const line = p.busLines[r.lineId]!;
          const len = lengths.get(r.lineId);
          return (
            <div className="knx-line" key={r.lineId} data-testid="knx-line">
              <h4>{t('knx.line', { address: r.address })}</h4>
              <div className="knx-line-fields">
                <NumberField
                  label={t('knx.area')}
                  value={line.area}
                  onCommit={(v) => dispatch(updateBusLine({ id: line.id, area: v }))}
                />
                <NumberField
                  label={t('knx.lineNo')}
                  value={line.line}
                  onCommit={(v) => dispatch(updateBusLine({ id: line.id, line: v }))}
                />
                <OptionalNumberField
                  label={t('knx.supply')}
                  value={line.supplyMa}
                  testId="knx-supply"
                  onCommit={(v) => dispatch(updateBusLine({ id: line.id, supplyMa: v }))}
                />
              </div>
              <p className="meta" data-testid="knx-units">
                {t('knx.units', { units: r.units, budget: r.budget ?? '?' })} ·{' '}
                {t('knx.current', {
                  current: r.currentMa,
                  supply: r.supplyMa === null ? t('knx.supplyNone') : `${r.supplyMa} mA`,
                })}
              </p>
              {len && (
                <p className="meta" data-testid="knx-lengths">
                  {t('knx.lengths', {
                    total: metres(len.totalMm),
                    totalMax: len.limits.segmentMaxM ?? '?',
                    supply: len.supplyMaxMm === null ? '?' : metres(len.supplyMaxMm),
                    supplyMax: len.limits.supplyToDeviceMaxM ?? '?',
                    device: len.deviceMaxMm === null ? '?' : metres(len.deviceMaxMm),
                    deviceMax: len.limits.deviceToDeviceMaxM ?? '?',
                  })}
                </p>
              )}
              {r.issues.length + (len?.issues.length ?? 0) > 0 && (
                <ul className="proposal-warnings">
                  {r.issues.map((i) => (
                    <li key={i} data-code={i}>
                      {t(`knx.issue.${i}`, { count: r.unknownCurrent })}
                    </li>
                  ))}
                  {len?.issues.map((i) => (
                    <li key={i} data-code={i}>
                      {t(`knx.issue.${i}`, {
                        count: len.unrouted,
                        max:
                          i === 'segmentTooLong'
                            ? len.limits.segmentMaxM
                            : i === 'supplyTooFar'
                              ? len.limits.supplyToDeviceMaxM
                              : len.limits.deviceToDeviceMaxM,
                      })}
                    </li>
                  ))}
                </ul>
              )}
              <ul className="knx-members">
                {r.members.map((m) => (
                  <li key={m.physical}>
                    <code>{m.physical}</code> {memberText(m.ref)}
                  </li>
                ))}
              </ul>
              <BusChain lineId={r.lineId} />
            </div>
          );
        })}
      </section>
      <section>
        <h3>{t('knx.ga')}</h3>
        <div className="knx-ga-tools">
          <SelectField
            label={t('knx.scheme')}
            value={p.groupAddressScheme}
            options={GROUP_ADDRESS_SCHEMES.map((s) => [s, t(`knx.schemeOpt.${s}`)])}
            onChange={(v) => dispatch(setGroupAddressScheme({ scheme: v as GroupAddressScheme }))}
          />
          <KnxPlanDialog />
          {(['csv', 'xml'] as const).map((format) => (
            <button
              key={format}
              data-testid={format === 'csv' ? 'knx-export' : 'knx-export-xml'}
              disabled={gas.length === 0}
              onClick={() => {
                const options = {
                  functionName: (f: ControlFunction) => t(`link.function.${f}`),
                  itemOf: (c: string) => byCode.get(c) ?? null,
                  verifyText: t('knx.verify'),
                };
                const text =
                  format === 'csv' ? groupAddressCsv(p, options) : groupAddressXml(p, options);
                downloadBytes(
                  new TextEncoder().encode(text),
                  `${t('knx.fileName')}.${format}`,
                  format === 'csv' ? 'text/csv' : 'application/xml',
                );
              }}
            >
              {t(format === 'csv' ? 'knx.export' : 'knx.exportXml')}
            </button>
          ))}
          <KnxHandover />
          <KnxEtsImport memberText={memberText} />
          <KnxProductCheck memberText={memberText} />
        </div>
        {p.groupAddressScheme === 'roles' && <KnxSchemeEditor />}
        {keys.length > 0 && <p className="hint">{t('knx.exportHint')}</p>}
        {missing.length > 0 && (
          <p role="alert">
            Povely bez adresy se neexportují ({missing.length}). Použijte Navrhnout adresy a vazby.
          </p>
        )}
        {gas.length === 0 ? (
          <p className="hint">{t('knx.gaEmpty')}</p>
        ) : (
          <table className="knx-ga" data-testid="knx-ga">
            <thead>
              <tr>
                <th>{t('knx.address')}</th>
                <th>{t('knx.name')}</th>
                <th>{t('knx.function')}</th>
              </tr>
            </thead>
            <tbody>
              {gas.map(({ g }) => (
                <tr key={g.id} className={g.origin === 'manual' ? 'manual' : ''}>
                  <td>
                    <TextField
                      label=""
                      value={g.address}
                      testId="knx-ga-address"
                      onCommit={(v) =>
                        dispatch(
                          setGroupAddress({
                            target: g.target,
                            function: g.function,
                            ...(g.role ? { role: g.role } : {}),
                            address: v,
                          }),
                        )
                      }
                    />
                  </td>
                  <td>
                    {g.name || targetText(g.target)}
                    {g.origin === 'manual' && <span className="meta"> · {t('knx.manual')}</span>}
                    {g.verify && <span className="meta"> · {t('knx.verify')}</span>}
                  </td>
                  <td>
                    {t(`link.function.${g.function}`)} <code>{gaDpt(p, g) ?? '?'}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {(knx.elements.length > 0 || Object.keys(p.knxFunctions).length > 0) && (
        <KnxFunctions index={knx} />
      )}
      {knx.elements.length > 0 && <KnxSimulation />}
    </div>
  );
}

/**
 * Pořadí řetězu kabelu linie od rozvaděče (M4b, Q27): šipkami se pořadí zamkne jako ruční,
 * „Automaticky“ vrátí výpočet (nejbližší soused + 2-opt). Návrh zapojení ruční pořadí nemění.
 */
function BusChain(props: { lineId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const line = p.busLines[props.lineId];
  const { chain } = busLineChain(p, props.lineId);
  if (!line || chain.length < 2) return null;
  const physical = new Map(
    Object.values(p.busMembers)
      .filter((m) => m.lineId === line.id && m.member.kind === 'device')
      .map((m) => [
        m.member.kind === 'device' ? m.member.deviceId : '',
        `${line.area}.${line.line}.${m.index}`,
      ]),
  );
  const move = (i: number, dir: -1 | 1) => {
    const next = [...chain];
    [next[i], next[i + dir]] = [next[i + dir]!, next[i]!];
    dispatch(setBusLineOrder({ lineId: line.id, order: next }));
  };
  return (
    <div className="knx-chain" data-testid="knx-chain">
      <h5>
        {t('knx.chain.title')} ·{' '}
        <span data-testid="knx-chain-mode">
          {t(line.order ? 'knx.chain.manual' : 'knx.chain.auto')}
        </span>
      </h5>
      <ol>
        {chain.map((id, i) => (
          <li key={id} data-testid="knx-chain-item">
            <span>
              <code>{physical.get(id) ?? '?'}</code> {deviceCaption(p, id, byCode, labels)}
            </span>
            <button
              aria-label={t('knx.chain.up')}
              title={t('knx.chain.up')}
              data-testid="knx-chain-up"
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              ↑
            </button>
            <button
              aria-label={t('knx.chain.down')}
              title={t('knx.chain.down')}
              data-testid="knx-chain-down"
              disabled={i === chain.length - 1}
              onClick={() => move(i, 1)}
            >
              ↓
            </button>
          </li>
        ))}
      </ol>
      {line.order && (
        <button
          data-testid="knx-chain-auto"
          onClick={() => dispatch(setBusLineOrder({ lineId: line.id, order: null }))}
        >
          {t('knx.chain.reset')}
        </button>
      )}
    </div>
  );
}
