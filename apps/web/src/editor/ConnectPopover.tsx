import type { CatalogItem } from '@ed/catalog';
import {
  type ControlFunction,
  KEY_ACTIONS,
  knxFunctionActions,
  type KeyAction,
  type Id,
  type PanelDevice,
  bridgeLead,
  connectionOfDevice,
  isAssemblyBridge,
} from '@ed/core';
import {
  busLineChain,
  busMemberAt,
  isKnxDevice,
  addControlLink,
  keyBinding,
  keyNames,
  setKeyBinding,
  setGroupAddress,
  gaDpt,
  knxIndex,
  linkRole,
  roleDpt,
  knxSchemeOf,
  channelFunction,
  channelName,
  connectDevice,
  connectToPanelDeviceRule,
  disconnectDevice,
  isContact,
  isExtraLowVoltage,
  isPowered,
  ledSpan,
  linkStatus,
  outputPairRule,
  occupancy,
  outputUsage,
  panelByDevice,
  panelOccupancy,
  removeControlLink,
  suggestLedSpan,
  switchTerminals,
  switchWiring,
  terminalLabel,
  traceToPanel,
  keyFunctions,
} from '@ed/electrical';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { categoryIn, ledChannelsIn, useCatalog } from '../catalog';
import { TextField } from './fields';
import { deviceCaption, functionName } from '../proposalText';
import { useProjectStore } from '../store';

/** Kategorie, které ovládají jiné prvky (spínač, KNX tlačítko a čidla, PIR). */
export const CONTROLLER_CATEGORIES: readonly CatalogItem['category'][] = [
  'switch',
  'knxPushbutton',
  'knxSensor',
];

export function isController(item: CatalogItem | null | undefined): boolean {
  return (
    !!item &&
    (CONTROLLER_CATEGORIES.includes(item.category) ||
      item.code === 'GEN-PIR' ||
      // tlačítkové rozhraní do krabice; aktory do krabice samy nic neovládají
      (item.category === 'knxModule' && !item.led && !isPowered(item)))
  );
}

/** Výchozí funkce vazby podle ovládaného (žaluzie, stmívání, spínání). */
export function controlFunctionFor(
  target: CatalogItem | null | undefined,
  pd?: Pick<PanelDevice, 'channelType'> | null,
): ControlFunction {
  return target?.category === 'blind' ? 'blind' : channelFunction(pd?.channelType);
}

const sortByLabel = <T extends { label: string }>(xs: T[]) =>
  [...xs].sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }));

/** Kam je prvek připojený (okno „Připojit k“ i vlastnosti prvku), u rámečku s vysvětlením. */
export function LinkStatus(props: { deviceId: Id; labels: Map<Id, string>; testId: string }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const id = props.deviceId;
  const conn = connectionOfDevice(p, id);
  const status = linkStatus(p, id, (x) => byCode.get(p.devices[x]?.catalogCode ?? '') ?? null);
  const { terminal, path } = traceToPanel(p, id);
  return (
    <>
      <p className={`link-status ${status}`} data-testid={props.testId}>
        {status === 'connected' && terminal
          ? t('link.status.connected', {
              target: [
                terminalLabel(p, terminal),
                ...(conn?.to.kind === 'panelDevice'
                  ? ledSpan(conn.to, ledChannelsIn(p, byCode)(id)).slice(1).map(channelName)
                  : []),
              ].join('+'),
              order: props.labels.get(id) ?? '',
            })
          : status === 'connected'
            ? t('link.status.input', {
                device: deviceCaption(p, path.at(-1)!, byCode, props.labels),
              })
            : t(`link.status.${status}`)}
      </p>
      {conn && isAssemblyBridge(p, conn) && (
        <p className="hint" data-testid={`${props.testId}-bridged`}>
          {t('link.bridged', { lead: deviceCaption(p, bridgeLead(p, id), byCode, props.labels) })}
        </p>
      )}
    </>
  );
}

/**
 * Plovoucí okno „Připojit k“ u vybraného prvku (vzor UniFi Design Center: Connect To):
 * kam prvek vede (rozvaděč → přístroj → vývod/kanál, nebo předchozí prvek obvodu),
 * a u ovladačů co ovládají. Změny jdou přes příkazy (undo/redo).
 */
export function ConnectPopover(props: {
  connectBus: (id: Id, prev: Id, line?: Id) => void;
  deviceId: Id;
  labels: Map<Id, string>;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch, setConnectFor, pick, setPick, select } = useProjectStore();
  const { byCode } = useCatalog();
  const knx = useMemo(() => knxIndex(p, (c) => byCode.get(c) ?? null), [p, byCode]);
  const d = p.devices[props.deviceId];
  const item = d ? (byCode.get(d.catalogCode) ?? null) : null;
  const conn = d ? connectionOfDevice(p, d.id) : undefined;

  // LED na malé napětí vede nejčastěji za zdroj nebo ovladač v místnosti
  const elv = isExtraLowVoltage(item);
  const colors = d ? ledChannelsIn(p, byCode)(d.id) : 1;
  const initial = () => {
    if (conn?.to.kind === 'panelDevice') {
      const pd = p.panelDevices[conn.to.panelDeviceId];
      return {
        mode: 'panel' as const,
        panelId: pd?.panelId ?? null,
        panelDeviceId: conn.to.panelDeviceId as Id | null,
        channel: conn.to.channel,
        more: ledSpan(conn.to, colors).slice(1),
      };
    }
    const first = sortByLabel(Object.values(p.panels))[0];
    return {
      mode: conn?.to.kind === 'device' || elv ? ('device' as const) : ('panel' as const),
      panelId: first?.id ?? null,
      panelDeviceId: null as Id | null,
      channel: 1,
      more: [] as number[],
    };
  };
  const [key, setKey] = useState(1);
  const [long, setLong] = useState(false);
  const [form, setForm] = useState(initial);
  // jiný prvek nebo změna připojení zvenku (zpět, výběr v půdorysu) → načíst znovu
  const connKey = conn ? JSON.stringify(conn.to) : '';
  useEffect(() => setForm(initial()), [connKey]);

  if (!d) return null;
  const panel = panelByDevice(p, d.id);
  const close = () => {
    setPick(null);
    setConnectFor(null);
  };
  const title = deviceCaption(p, d.id, byCode, props.labels);

  // ---- rozvaděč: přehled místo připojení
  if (panel) {
    const occ = panelOccupancy(p, panel.id, categoryIn(p, byCode), ledChannelsIn(p, byCode));
    return (
      <div className="connect-popover" data-testid="connect-popover" role="dialog">
        <header>
          <strong>{t('link.panelTitle', { label: panel.label || '?' })}</strong>
          <button className="icon" aria-label={t('link.close')} onClick={close}>
            ×
          </button>
        </header>
        <p className="meta" data-testid="panel-occupancy">
          {t('link.occupancy', { used: occ.used, total: occ.total })}
        </p>
        <p className="hint">{t('link.panelHint')}</p>
      </div>
    );
  }

  const member = busMemberAt(p, d.id);
  const line = member ? p.busLines[member.lineId] : undefined;
  const chain = line ? busLineChain(p, line.id) : null;
  const pos = chain?.chain.indexOf(d.id) ?? -1;
  const previous = pos > 0 ? chain?.chain[pos - 1] : chain?.start;
  const next = chain?.chain[pos + 1];
  const contact = isContact(item);
  // kontakt se připojuje stejným oknem, jen na vstupy místo vývodů
  const connectable = isPowered(item) || contact || elv;
  const controller = isController(item);
  const wiring = switchWiring(item);
  const terminals = switchTerminals(p, item, d.id);
  const pickingControl = pick?.mode === 'control' && !pick.output;
  const trace = traceToPanel(p, d.id);
  const panels = sortByLabel(Object.values(p.panels));
  const panelDevices = sortByLabel(
    Object.values(p.panelDevices).filter(
      (x) =>
        x.panelId === form.panelId &&
        x.kind !== 'rcd' && // kontaktu a LED pásku jen přístroje, na které patří
        (!(contact || elv) || connectToPanelDeviceRule(item, x).ok),
    ),
  );
  const chosen = form.panelDeviceId ? p.panelDevices[form.panelDeviceId] : undefined;
  const categoryOf = categoryIn(p, byCode);
  const ledOf = ledChannelsIn(p, byCode);
  const usage = chosen ? outputUsage(p, chosen.id, categoryOf, ledOf) : [];
  const pairRule = (channel: number) =>
    outputPairRule(p, d.id, { panelDeviceId: chosen!.id, channel }, categoryOf, ledOf);
  // barevný pásek: každá barva má vlastní kanál
  const strip = elv && colors > 1;
  const span = [form.channel, ...form.more];
  const chosenRule =
    !chosen || form.mode !== 'panel'
      ? null
      : strip
        ? outputPairRule(
            p,
            d.id,
            { panelDeviceId: chosen.id, channel: form.channel, more: form.more },
            categoryOf,
            ledOf,
          )
        : pairRule(form.channel);
  const setColor = (i: number, channel: number) => {
    // první barva nastaví i ostatní na nejbližší volné, další se mění po jedné
    const next =
      (i === 0 && suggestLedSpan(p, d.id, chosen!.id, ledOf, channel)) ||
      span.map((c, k) => (k === i ? channel : c));
    setForm({ ...form, channel: next[0]!, more: next.slice(1) });
  };
  const upstream = conn?.to.kind === 'device' ? conn.to.deviceId : null;

  const save = () => {
    if (form.mode !== 'panel' || !form.panelDeviceId) return;
    dispatch(
      connectDevice({
        deviceId: d.id,
        to: {
          kind: 'panelDevice',
          panelDeviceId: form.panelDeviceId,
          channel: form.channel,
          ...(strip ? { more: form.more } : {}),
        },
      }),
    );
  };

  // ovládání: co prvek ovládá a odkud je ovládán
  const controls = Object.values(p.controlLinks).filter((l) => l.controllerId === d.id);
  const count =
    item?.category === 'knxPushbutton' || item?.symbol === 'knxInput'
      ? Math.min(8, item.knx?.channels ?? 0)
      : 0;
  const keys = Array.from({ length: count }, (_, i) => i + 1);
  const used = controls.some((l) => l.binding?.key === key && l.binding.long === long);
  const terminal = trace.terminal;
  const controlledBy = Object.values(p.controlLinks).filter(
    (l) =>
      (l.target.kind === 'device' && l.target.deviceId === d.id) ||
      (l.target.kind === 'channel' &&
        terminal &&
        l.target.panelDeviceId === terminal.panelDeviceId &&
        l.target.channel === terminal.channel &&
        conn?.to.kind === 'panelDevice'),
  );
  const describeTarget = (l: (typeof controls)[number]) =>
    l.target.kind === 'device'
      ? deviceCaption(p, l.target.deviceId, byCode, props.labels)
      : l.target.kind === 'function'
        ? functionName(p, l.target.functionId)
        : terminalLabel(p, { panelDeviceId: l.target.panelDeviceId, channel: l.target.channel });
  const functionOf = (l: (typeof controls)[number]) =>
    l.target.kind === 'function' ? p.knxFunctions[l.target.functionId] : undefined;
  const actionsOf = (l: (typeof controls)[number]): readonly KeyAction[] => {
    const f = functionOf(l);
    return f ? knxFunctionActions(f) : KEY_ACTIONS;
  };
  const scenesOf = (l: (typeof controls)[number]): { number: number; name: string }[] => {
    const f = functionOf(l);
    return f?.kind === 'scenes'
      ? f.scenes
      : Array.from({ length: 64 }, (_, i) => ({ number: i + 1, name: '' }));
  };
  /** Povely centrálních funkcí a scény, které může klávesa volat. */
  const functionKeys = Object.values(p.knxFunctions).flatMap(
    (f): { id: Id; action: KeyAction; scene?: number; text: string }[] =>
      f.kind === 'scenes'
        ? f.scenes.map((s) => ({
            id: f.id,
            action: 'scene',
            scene: s.number,
            text: `${f.name} · ${s.number} ${s.name}`,
          }))
        : f.kind === 'central'
          ? knxFunctionActions(f).map((action) => ({
              id: f.id,
              action,
              text: `${f.name} · ${keyNames[action]}`,
            }))
          : [],
  );
  const actuators = sortByLabel(
    Object.values(p.panelDevices).filter((x) => x.kind === 'knxActuator'),
  );

  return (
    <div className="connect-popover" data-testid="connect-popover" role="dialog">
      <header>
        <strong>{title}</strong>
        <button className="icon" aria-label={t('link.close')} onClick={close}>
          ×
        </button>
      </header>

      {isKnxDevice(item) && (
        <div className="link-controls" data-testid="manual-bus">
          <h4>
            Sběrnice KNX {line && member ? line.area + '.' + line.line + '.' + member.index : ''}
          </h4>
          {line && (
            <p className="meta">
              {previous
                ? 'Od ' + deviceCaption(p, previous, byCode, props.labels)
                : 'Začátek bez rozvaděče'}
              {next ? ' → dále ' + deviceCaption(p, next, byCode, props.labels) : ''}
            </p>
          )}
          <button
            data-testid="bus-pick"
            className={pick?.mode === 'bus' ? 'active' : ''}
            onClick={() => setPick(pick?.mode === 'bus' ? null : { mode: 'bus', deviceId: d.id })}
          >
            {pick?.mode === 'bus' ? 'Zrušit výběr' : 'Vybrat předchozí prvek v půdorysu'}
          </button>
          <select
            aria-label="Připojit KNX za"
            style={{ width: '100%', marginTop: 6 }}
            value=""
            onChange={(e) => {
              const [prev, lineId] = e.target.value.split('#');
              if (prev) props.connectBus(d.id, prev as Id, lineId as Id | undefined);
            }}
          >
            <option value="">Nebo vybrat ze seznamu…</option>
            {Object.values(p.panels).flatMap((panel) => {
              if (line?.panelId && line.panelId !== panel.id) return [];
              const lines = Object.values(p.busLines).filter((l) => l.panelId === panel.id);
              if (!line && lines.length)
                return lines.map((l) => (
                  <option key={l.id} value={panel.deviceId + '#' + l.id}>
                    {panel.label} · KNX {l.area}.{l.line}
                  </option>
                ));
              return [
                <option key={panel.id} value={panel.deviceId}>
                  {panel.label} · rozvaděč
                </option>,
              ];
            })}
            {Object.values(p.devices)
              .filter((v) => v.id !== d.id && isKnxDevice(byCode.get(v.catalogCode) ?? null))
              .map((v) => {
                const m = busMemberAt(p, v.id);
                const l = m ? p.busLines[m.lineId] : undefined;
                return (
                  <option key={v.id} disabled={!!(l && line && line.id !== l.id)} value={v.id}>
                    {l && m ? l.area + '.' + l.line + '.' + m.index + ' · ' : ''}
                    {deviceCaption(p, v.id, byCode, props.labels)}
                  </option>
                );
              })}
          </select>
          <small>Prvek se vloží za vybraný bod linie. Tvar kabelu upravíte ve výkresu.</small>
        </div>
      )}
      {connectable && (
        <>
          <LinkStatus deviceId={d.id} labels={props.labels} testId="connect-status" />
          <div className="segmented" role="tablist">
            <button
              className={form.mode === 'panel' ? 'active' : ''}
              onClick={() => setForm({ ...form, mode: 'panel' })}
              data-testid="connect-mode-panel"
            >
              {t('link.toPanel')}
            </button>
            <button
              className={form.mode === 'device' ? 'active' : ''}
              onClick={() => setForm({ ...form, mode: 'device' })}
              data-testid="connect-mode-device"
            >
              {t('link.toDevice')}
            </button>
          </div>

          {form.mode === 'panel' && panels.length === 0 && (
            <p className="hint">{t('link.noPanel')}</p>
          )}
          {form.mode === 'panel' && panels.length > 0 && (
            <>
              <label>
                {t('link.panel')}
                <select
                  data-testid="connect-panel"
                  value={form.panelId ?? ''}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      panelId: e.target.value as Id,
                      panelDeviceId: null,
                      channel: 1,
                      more: [],
                    })
                  }
                >
                  {panels.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label || '?'}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('link.panelDevice')}
                <select
                  data-testid="connect-device"
                  value={form.panelDeviceId ?? ''}
                  onChange={(e) => {
                    const id = (e.target.value || null) as Id | null;
                    // kontakt a pásek rovnou na první volný vstup nebo kanál
                    if (strip && id) {
                      const next =
                        suggestLedSpan(p, d.id, id, ledOf) ??
                        Array.from({ length: colors }, (_, i) => i + 1);
                      setForm({
                        ...form,
                        panelDeviceId: id,
                        channel: next[0]!,
                        more: next.slice(1),
                      });
                      return;
                    }
                    const free =
                      (contact || elv) && id
                        ? outputUsage(p, id).find(
                            (u) =>
                              u.direct.length === 0 &&
                              outputPairRule(
                                p,
                                d.id,
                                { panelDeviceId: id, channel: u.channel },
                                categoryOf,
                                ledOf,
                              ).ok,
                          )
                        : undefined;
                    setForm({ ...form, panelDeviceId: id, channel: free?.channel ?? 1, more: [] });
                  }}
                >
                  <option value="">{t('link.choose')}</option>
                  {panelDevices.map((x) => {
                    const rule = connectToPanelDeviceRule(item, x);
                    const occ = occupancy(p, x.id, categoryOf, ledOf);
                    return (
                      <option key={x.id} value={x.id} disabled={!rule.ok}>
                        {x.label || '?'} · {t(`panelDevice.kind.${x.kind}`)}
                        {x.channelType ? ` ${t(`panelDevice.channelType.${x.channelType}`)}` : ''}
                        {occ.total > 1
                          ? ` – ${t('link.channelsFree', { free: occ.total - occ.used, total: occ.total })}`
                          : ''}
                        {!rule.ok ? ` – ${t(`link.refusal.${rule.reason}`)}` : ''}
                      </option>
                    );
                  })}
                </select>
              </label>
              {elv && panelDevices.length === 0 && (
                <p className="hint" data-testid="connect-no-led">
                  {t('link.noLedActuator')}
                </p>
              )}
              {contact && panelDevices.length === 0 && (
                <p className="hint" data-testid="connect-no-inputs">
                  {t('link.noInputs')}
                </p>
              )}
              {chosen &&
                strip &&
                usage.length > 0 &&
                span.map((value, i) => (
                  <label key={i}>
                    {t('link.colorChannel', { color: t(`led.colors.${colors}.${i}`) })}
                    <select
                      data-testid={`connect-color-${i + 1}`}
                      value={value}
                      onChange={(e) => setColor(i, Number(e.target.value))}
                    >
                      {usage.map((u) => {
                        const other = span.findIndex((c, k) => k !== i && c === u.channel);
                        const busy =
                          u.direct.some((x) => x !== d.id) ||
                          (u.led !== null &&
                            !(
                              conn?.to.kind === 'panelDevice' &&
                              conn.to.panelDeviceId === chosen.id &&
                              ledSpan(conn.to, colors).includes(u.channel)
                            ));
                        return (
                          <option key={u.channel} value={u.channel}>
                            {u.name} –{' '}
                            {other >= 0
                              ? t(`led.colors.${colors}.${other}`)
                              : t(busy ? 'link.colorTaken' : 'link.free')}
                          </option>
                        );
                      })}
                    </select>
                  </label>
                ))}
              {chosen && !strip && usage.length > 1 && (
                <label>
                  {t(contact ? 'link.input' : 'link.channel')}
                  <select
                    data-testid="connect-channel"
                    value={form.channel}
                    onChange={(e) => setForm({ ...form, channel: Number(e.target.value) })}
                  >
                    {usage.map((u) => {
                      const rule = pairRule(u.channel);
                      return (
                        <option key={u.channel} value={u.channel} disabled={!rule.ok}>
                          {u.name} –{' '}
                          {!rule.ok
                            ? t(`link.refusal.${rule.reason}`)
                            : u.direct.length > 0
                              ? t('link.used', { count: u.devices.length })
                              : t('link.free')}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}
              {chosenRule && !chosenRule.ok && (
                <p className="hint warn" data-testid="connect-pair-refusal">
                  {t(`link.refusal.${chosenRule.reason}`)}
                </p>
              )}
              {chosen && usage.length === 0 && (
                <p className="hint">{t(contact ? 'link.noInputCount' : 'link.noChannels')}</p>
              )}
            </>
          )}

          {form.mode === 'device' && (
            <>
              <p className="meta" data-testid="connect-upstream">
                {upstream
                  ? t('link.after', { device: deviceCaption(p, upstream, byCode, props.labels) })
                  : t('link.afterNone')}
              </p>
              <button
                data-testid="connect-pick"
                className={pick?.mode === 'connect' ? 'active' : ''}
                onClick={() =>
                  setPick(pick?.mode === 'connect' ? null : { mode: 'connect', deviceId: d.id })
                }
              >
                {pick?.mode === 'connect' ? t('link.picking') : t('link.pick')}
              </button>
              {contact && <p className="hint">{t('link.contactBehind')}</p>}
              {elv && <p className="hint">{t('link.ledBehind')}</p>}
            </>
          )}
        </>
      )}
      {!connectable && !controller && <p className="hint">{t('link.notPowered')}</p>}

      {terminals.length > 0 && (
        <div className="link-controls" data-testid="switch-terminals">
          <h4>{t('link.terminals.title')}</h4>
          <ul>
            {terminals.map((term) => {
              const active =
                pick?.deviceId === d.id &&
                (term.kind === 'traveller'
                  ? pick.mode === 'traveller'
                  : pick.mode === 'control' && pick.output === term.output);
              const full = term.kind === 'traveller' && term.devices.length > 0;
              return (
                <li key={term.id} data-testid={`terminal-${term.id}`}>
                  <span>
                    <strong>{t(`link.terminals.${wiring}.${term.id}`)}</strong>
                    {': '}
                    {term.devices.length
                      ? term.devices
                          .map((id) => deviceCaption(p, id, byCode, props.labels))
                          .join(', ')
                      : t('link.free')}
                  </span>
                  {!full && (
                    <button
                      className={active ? 'active' : ''}
                      onClick={() =>
                        setPick(
                          active
                            ? null
                            : term.kind === 'traveller'
                              ? { mode: 'traveller', deviceId: d.id }
                              : { mode: 'control', deviceId: d.id, output: term.output },
                        )
                      }
                    >
                      {active ? t('link.picking') : t(`link.terminals.add.${term.kind}`)}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {controller && (
        <div className="link-controls">
          {count > 0 && (
            <div className="knx-keys">
              <h4>Klávesa pro nový povel</h4>
              <div>
                {keys.map((n) => (
                  <button
                    key={n}
                    aria-pressed={key === n}
                    onClick={() => {
                      setPick(null);
                      setKey(n);
                    }}
                  >
                    {n}
                    {controls.some((l) => l.binding?.key === n) ? ' •' : ''}
                  </button>
                ))}
              </div>
              <div>
                {[false, true].map((v) => (
                  <button
                    key={String(v)}
                    aria-pressed={long === v}
                    onClick={() => {
                      setPick(null);
                      setLong(v);
                    }}
                  >
                    {v ? 'Dlouhý stisk' : 'Krátký stisk'}
                  </button>
                ))}
              </div>
              {functionKeys.length > 0 && (
                <select
                  aria-label={t('knxFn.key')}
                  data-testid="key-function"
                  value=""
                  disabled={used}
                  onChange={(e) => {
                    const o = functionKeys[Number(e.target.value)];
                    if (o)
                      dispatch(
                        addControlLink({
                          controllerId: d.id,
                          target: { kind: 'function', functionId: o.id },
                          function: keyFunctions[o.action],
                          binding: {
                            key,
                            long,
                            action: o.action,
                            ...(o.scene ? { scene: o.scene } : {}),
                          },
                        }),
                      );
                  }}
                >
                  <option value="">{t('knxFn.key')}</option>
                  {functionKeys.map((o, i) => (
                    <option key={i} value={i}>
                      {o.text}
                    </option>
                  ))}
                </select>
              )}
              {used && (
                <small>Stisk je obsazený. Povel upravte níže nebo vyberte jiný stisk.</small>
              )}
            </div>
          )}
          <h4>{t('link.controls')}</h4>
          {controls.length === 0 && <p className="meta">{t('link.none')}</p>}
          <ul data-testid="control-list">
            {controls.map((l) => (
              <li key={l.id}>
                <span style={{ minWidth: 0 }}>
                  {count > 0 && (
                    <div className="knx-key-row">
                      <select
                        aria-label="Klávesa a stisk"
                        value={l.binding ? l.binding.key * 2 + Number(l.binding.long) : ''}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          dispatch(
                            setKeyBinding({
                              id: l.id,
                              binding: {
                                ...(l.binding ?? keyBinding(1, false, l.function)),
                                key: Math.floor(v / 2),
                                long: !!(v % 2),
                              },
                            }),
                          );
                        }}
                      >
                        <option disabled value="">
                          Přiřadit klávesu…
                        </option>
                        {keys.flatMap((n) =>
                          [false, true].map((v) => (
                            <option
                              key={2 * n + Number(v)}
                              value={2 * n + Number(v)}
                              disabled={controls.some(
                                (other) =>
                                  other.id !== l.id &&
                                  other.binding?.key === n &&
                                  other.binding.long === v,
                              )}
                            >
                              {n} · {v ? 'dlouhý' : 'krátký'}
                            </option>
                          )),
                        )}
                      </select>
                      {l.binding && (
                        <select
                          aria-label="Povel"
                          value={l.binding.action}
                          onChange={(e) => {
                            const action = e.target.value as KeyAction;
                            dispatch(
                              setKeyBinding({
                                id: l.id,
                                binding: {
                                  key: l.binding!.key,
                                  long: l.binding!.long,
                                  action,
                                  ...(action === 'scene' ? { scene: 1 } : {}),
                                },
                              }),
                            );
                          }}
                        >
                          {actionsOf(l).map((a) => (
                            <option key={a} value={a}>
                              {keyNames[a]}
                            </option>
                          ))}
                        </select>
                      )}
                      {l.binding?.action === 'scene' && (
                        <select
                          aria-label="Číslo scény"
                          value={l.binding.scene}
                          onChange={(e) =>
                            dispatch(
                              setKeyBinding({
                                id: l.id,
                                binding: { ...l.binding!, scene: Number(e.target.value) },
                              }),
                            )
                          }
                        >
                          {scenesOf(l).map((s) => (
                            <option value={s.number} key={s.number}>
                              Scéna {s.number} {s.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                  {t(`link.function.${l.function}`)}
                  {l.output ? ` (${t('link.terminals.output', { n: l.output })})` : ''} →{' '}
                  {describeTarget(l)}
                  {count > 0 && (
                    <>
                      <TextField
                        label={
                          'Skupinová adresa · ' +
                          (knx.addressFor(l)
                            ? (gaDpt(p, knx.addressFor(l)!) ?? '?')
                            : roleDpt(knxSchemeOf(p), linkRole(l)))
                        }
                        testId="key-address"
                        value={knx.addressFor(l)?.address ?? ''}
                        onCommit={(address) =>
                          dispatch(
                            setGroupAddress({
                              ...knx.addressSlot(l),
                              address,
                              ...(!knx.addressFor(l)
                                ? {
                                    name:
                                      describeTarget(l) + ' – ' + t('link.function.' + l.function),
                                  }
                                : {}),
                            }),
                          )
                        }
                      />
                      {!knx.addressFor(l) && (
                        <small>Zadejte např. 1/0/1 nebo použijte Navrhnout zapojení.</small>
                      )}
                    </>
                  )}
                </span>
                <button
                  className="icon"
                  aria-label={t('action.delete')}
                  onClick={() => dispatch(removeControlLink({ id: l.id }))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="row">
            <button
              data-testid="control-pick"
              disabled={used}
              className={pickingControl ? 'active' : ''}
              onClick={() =>
                setPick(
                  pickingControl
                    ? null
                    : {
                        mode: 'control',
                        deviceId: d.id,
                        ...(count ? { keyPress: { key, long } } : {}),
                      },
                )
              }
            >
              {pickingControl ? t('link.picking') : t('link.addControlled')}
            </button>
            {actuators.length > 0 && (
              <select
                data-testid="control-channel"
                disabled={used}
                value=""
                onChange={(e) => {
                  const [pdId, ch] = e.target.value.split('#');
                  const pd = p.panelDevices[pdId as Id];
                  if (!pd) return;
                  dispatch(
                    addControlLink({
                      controllerId: d.id,
                      ...(count
                        ? { binding: keyBinding(key, long, controlFunctionFor(null, pd)) }
                        : {}),
                      target: { kind: 'channel', panelDeviceId: pd.id, channel: Number(ch) },
                      function: controlFunctionFor(null, pd),
                    }),
                  );
                }}
              >
                <option value="">{t('link.addChannel')}</option>
                {actuators.flatMap((a) =>
                  outputUsage(p, a.id).map((u) => (
                    <option key={`${a.id}#${u.channel}`} value={`${a.id}#${u.channel}`}>
                      {terminalLabel(p, { panelDeviceId: a.id, channel: u.channel })}
                      {u.devices[0]
                        ? ` → ${deviceCaption(p, u.devices[0], byCode, props.labels)}`
                        : ''}
                    </option>
                  )),
                )}
              </select>
            )}
          </div>
        </div>
      )}

      {controlledBy.length > 0 && (
        <div className="link-controls">
          <h4>{t('link.controlledBy')}</h4>
          <ul data-testid="controlled-by">
            {controlledBy.map((l) => (
              <li key={l.id}>
                <button
                  className="linklike"
                  onClick={() => select({ kind: 'device', id: l.controllerId })}
                >
                  {deviceCaption(p, l.controllerId, byCode, props.labels)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <footer>
        {connectable && conn && (
          <button
            data-testid="connect-disconnect"
            onClick={() => dispatch(disconnectDevice({ deviceId: d.id }))}
          >
            {t('link.disconnect')}
          </button>
        )}
        <span className="spacer" />
        <button onClick={close}>{t('link.cancel')}</button>
        {connectable && form.mode === 'panel' && (
          <button
            className="primary"
            data-testid="connect-save"
            disabled={
              !form.panelDeviceId || chosenRule?.ok === false || (contact && usage.length === 0)
            }
            onClick={save}
          >
            {t('link.save')}
          </button>
        )}
      </footer>
    </div>
  );
}
