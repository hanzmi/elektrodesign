import type { ControlLink, ControlTarget, GroupAddress, Id, KeyAction } from '@ed/core';
import {
  type KnxCommand,
  type KnxElement,
  type KnxIndex,
  type KnxOutput,
  type KnxParticipant,
  addControlLink,
  channelName,
  freeBusIndex,
  keyActionsFor,
  keyFunctions,
  keyNames,
  knxSchemeOf,
  removeControlLink,
  setBusLineOrder,
  setBusMember,
  terminalLabel,
} from '@ed/electrical';
import { roomFinder } from '@ed/geometry';
import { ArrowDownRegular, ArrowUpRegular } from '@fluentui/react-icons';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { remedy } from '../findingText';
import { commandIssue, reactionText } from '../knxParticipants';
import { goTo, showDeviceInPlan, showRow } from '../navigate';
import { deviceCaption, functionName } from '../proposalText';
import { useProjectStore } from '../store';
import { Action, IconAction } from '../ui/controls';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, SelectField } from './fields';
import { findingMessage } from './findingMessage';
import { KeyAddress, KeyCommand, KeyPress, keyNumbers } from './KnxKeys';
import { roomName } from './SelectionCard';
import { useFindings } from './routing';
import './knx.css';

/** Názvy účastníků a cílů, společné pro řádek i podrobnosti. */
function useNames() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const find = useMemo(() => roomFinder(p), [p]);
  const device = (id: Id) => deviceCaption(p, id, byCode, labels);
  const room = (id: Id) => {
    const at = find(id);
    const r = at && p.rooms[at];
    return r ? roomName(t, p, r) : '';
  };
  return {
    t,
    p,
    device,
    room,
    /** Prvek i s místností: stejných světel bývá v domě víc. */
    load: (id: Id) => [device(id), room(id)].filter(Boolean).join(', '),
    participant: (x: KnxParticipant) => {
      const pd = p.panelDevices[x.id];
      return pd
        ? `${p.panels[pd.panelId]?.label ?? '?'}/${pd.label} · ${t(`panelDevice.kind.${pd.kind}`)}`
        : device(x.id);
    },
    target: (tg: ControlTarget) =>
      tg.kind === 'device'
        ? device(tg.deviceId)
        : tg.kind === 'function'
          ? functionName(p, tg.functionId)
          : terminalLabel(p, { panelDeviceId: tg.panelDeviceId, channel: tg.channel }),
  };
}

/** Nálezy, které patří tomuto účastníkovi. */
function useOwnFindings(x: KnxParticipant) {
  const all = useFindings();
  return all.filter(
    (f) =>
      f.ruleId === 'KNX' &&
      f.severity !== 'info' &&
      f.entity.kind === x.ref.kind &&
      'id' in f.entity &&
      f.entity.id === x.id,
  );
}

const problems = (x: KnxParticipant) =>
  x.commands.reduce((n, c) => n + c.issues.length, 0) + (x.lineId ? 0 : 1);

export interface MembersProps {
  index: KnxIndex;
  open: Id | null;
  setOpen: (id: Id | null) => void;
}

/** Účastník sběrnice: adresa, název a stav; po rozbalení povely, výstupy a cesta k opravě. */
function Member({
  of: x,
  testId,
  actions,
  ...props
}: MembersProps & { of: KnxParticipant; testId: string; actions?: ReactNode }) {
  const { t, participant, room } = useNames();
  const found = useOwnFindings(x);
  const open = props.open === x.id;
  const bad = found.length + problems(x);
  return (
    <li data-testid={testId} data-entity={x.id} className="knx-member">
      <div className="knx-member-row">
        <button
          type="button"
          className="knx-member-name"
          aria-expanded={open}
          data-testid="knx-member-open"
          onClick={() => props.setOpen(open ? null : x.id)}
        >
          <span>
            <code>{x.physical ?? '–'}</code> {participant(x)}
          </span>
          <small>
            {[
              x.ref.kind === 'device' && room(x.id),
              x.commands.length > 0 && t('knxMember.commands', { count: x.commands.length }),
              x.outputs.length > 0 && t('knxMember.outputs', { count: x.outputs.length }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
          {bad > 0 && (
            <strong className="knx-member-bad" data-testid="knx-member-issues">
              {t('knxMember.issues', { count: bad })}
            </strong>
          )}
        </button>
        {actions}
      </div>
      {open && <Detail of={x} index={props.index} />}
    </li>
  );
}

function Detail({ of: x, index }: { of: KnxParticipant; index: KnxIndex }) {
  const { t, p } = useNames();
  const dispatch = useProjectStore((s) => s.dispatch);
  const found = useOwnFindings(x);
  const lines = Object.values(p.busLines).sort((a, b) => a.area - b.area || a.line - b.line);
  const place = (lineId: Id, n: number | null) => {
    if (n === null) useProjectStore.setState({ commandError: t('knxMember.lineFull') });
    else dispatch(setBusMember({ member: x.ref, lineId, index: n }));
  };
  const pd = p.panelDevices[x.id];
  return (
    <div className="knx-member-detail" data-testid="knx-member">
      <div className="knx-member-place">
        <SelectField
          label={t('knxMember.line')}
          testId="knx-member-line"
          value={x.lineId ?? ''}
          options={[
            ...(x.lineId ? [] : [['', t('knxMember.noLine')] as [string, string]]),
            ...lines.map((l): [string, string] => [
              l.id,
              [`${l.area}.${l.line}`, l.panelId && p.panels[l.panelId]?.label]
                .filter(Boolean)
                .join(' · '),
            ]),
          ]}
          onChange={(id) => id && place(id as Id, freeBusIndex(p, id as Id))}
        />
        {x.lineId && (
          <NumberField
            label={t('knxMember.index')}
            testId="knx-member-index"
            value={x.index}
            onCommit={(n) => place(x.lineId!, n)}
          />
        )}
        {x.position !== null && (
          <span className="meta">{t('knxMember.position', { n: x.position })}</span>
        )}
        {pd ? (
          <Action
            small
            kind="quiet"
            data-testid="knx-member-panel"
            onClick={() =>
              goTo('panel', pd.id, { panel: { id: pd.panelId, device: pd.id, sub: 'front' } })
            }
          >
            {t('knxMember.showPanel')}
          </Action>
        ) : (
          <>
            <Action
              small
              kind="quiet"
              data-testid="knx-member-plan"
              onClick={() => showDeviceInPlan(x.id, x.id)}
            >
              {t('knxMember.showPlan')}
            </Action>
            <Action
              small
              kind="quiet"
              data-testid="knx-member-connect"
              onClick={() => showDeviceInPlan(x.id, x.id, true)}
            >
              {t('knxMember.connect')}
            </Action>
          </>
        )}
      </div>
      {found.length > 0 && (
        <ul className="proposal-warnings" data-testid="knx-member-findings">
          {found.map((f, i) => (
            <li key={i} data-code={f.code}>
              {findingMessage(t, f, (id) => id)} {remedy(f.code)}
            </li>
          ))}
        </ul>
      )}
      {(x.controller || x.commands.length > 0) && <Commands of={x} index={index} />}
      {x.outputs.length > 0 && <Outputs of={x} />}
    </div>
  );
}

/** Účastník, který funkci obsluhuje: aktor, modul nebo čidlo. */
const hostOf = (e: KnxElement): Id =>
  e.target.kind === 'channel' ? e.target.panelDeviceId : e.target.deviceId;

function Commands({ of: x, index }: { of: KnxParticipant; index: KnxIndex }) {
  const { t, load, target } = useNames();
  const dispatch = useProjectStore((s) => s.dispatch);
  const links = x.commands.map((c) => c.link);
  const free = keyNumbers(x.keys).filter((n) => !links.some((l) => l.binding?.key === n));
  const controls = (c: KnxCommand) => {
    const e = c.element;
    if (!e) return target(c.link.target);
    return (
      <>
        {e.deviceIds.map((id) => (
          <Action
            key={id}
            small
            kind="quiet"
            data-testid="knx-command-device"
            hint={t('knxMember.showPlan')}
            onClick={() => showDeviceInPlan(id, x.id)}
          >
            {load(id)}
          </Action>
        ))}
        {hostOf(e) !== x.id && (
          <Action
            small
            kind="quiet"
            data-testid="knx-command-output"
            onClick={() => showRow(hostOf(e))}
          >
            {`→ ${target(e.target)}`}
          </Action>
        )}
      </>
    );
  };
  return (
    <section>
      <h5>{t(x.keys ? 'knxMember.keysTitle' : 'knxMember.sensorTitle')}</h5>
      {x.commands.length === 0 ? (
        <p className="hint">{t('knxMember.noCommands')}</p>
      ) : (
        <div className="knx-wide">
          <div className="table-scroll">
            <table className="knx-ga knx-commands" data-testid="knx-commands">
              <thead>
                <tr>
                  {x.keys > 0 && <th>{t('knxMember.place')}</th>}
                  {x.keys > 0 && <th>{t('knxMember.command')}</th>}
                  <th>{t('knxMember.target')}</th>
                  <th>{t('knxMember.address')}</th>
                  <th>{t('knxMember.status')}</th>
                  <th>{t('knxMember.what')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {x.commands.map((c) => (
                  <tr key={c.link.id} data-testid="knx-command">
                    {x.keys > 0 && (
                      <td>
                        <KeyPress link={c.link} siblings={links} count={x.keys} />
                      </td>
                    )}
                    {x.keys > 0 && (
                      <td>
                        <KeyCommand link={c.link} index={index} />
                      </td>
                    )}
                    <td>{controls(c)}</td>
                    <td>
                      <KeyAddress bare link={c.link} index={index} name={target(c.link.target)} />
                    </td>
                    <td>{c.status ? <code>{c.status.address}</code> : t('knxMember.noStatus')}</td>
                    <td className="knx-what">
                      {!c.issues.includes('unsupported') && reactionText(c)}
                      {c.issues.map((i) => (
                        <small key={i} className="knx-issue" data-code={i}>
                          {commandIssue(i)}
                        </small>
                      ))}
                    </td>
                    <td>
                      <IconAction
                        kind="danger"
                        icon={undefined}
                        label={t('knxMember.remove')}
                        data-testid="knx-command-remove"
                        onClick={() => dispatch(removeControlLink({ id: c.link.id }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {x.keys > 0 && free.length > 0 && (
        <p className="meta" data-testid="knx-free-keys">
          {t('knxMember.free', { list: free.join(', ') })}
        </p>
      )}
      <AddCommand key={links.length} of={x} index={index} />
    </section>
  );
}

/** Nový povel: volný stisk, cíl a co s ním udělat. */
function AddCommand({ of: x, index }: { of: KnxParticipant; index: KnxIndex }) {
  const { t, p, load, target } = useNames();
  const dispatch = useProjectStore((s) => s.dispatch);
  const presses = keyNumbers(x.keys)
    .flatMap((key) => [false, true].map((long) => ({ key, long })))
    .filter(
      ({ key, long }) =>
        !x.commands.some((c) => c.link.binding?.key === key && c.link.binding.long === long),
    );
  const [press, setPress] = useState('');
  const [to, setTo] = useState('');
  const [command, setCommand] = useState<KeyAction | ''>('');
  const targets: { text: string; target: ControlTarget }[] = [
    ...index.elements
      .filter((e) => e.kind === 'light' || e.kind === 'blind')
      .map((e) => ({
        text: `${load(e.deviceId)} → ${target(e.target)}`,
        target: e.target as ControlTarget,
      }))
      .sort((a, b) => a.text.localeCompare(b.text, 'cs', { numeric: true })),
    ...(x.keys
      ? Object.values(p.knxFunctions).flatMap((f) =>
          f.kind === 'central' || f.kind === 'scenes'
            ? [{ text: f.name, target: { kind: 'function' as const, functionId: f.id } }]
            : [],
        )
      : []),
  ];
  if (x.keys > 0 && presses.length === 0) return null;
  const chosen = to === '' ? undefined : targets[Number(to)];
  const actions = chosen ? keyActionsFor(p, index, chosen.target) : [];
  const action = command && actions.includes(command) ? command : actions[0];
  const at = presses[Number(press || 0)];
  const add = () => {
    if (!chosen || !action) return;
    const scenes =
      chosen.target.kind === 'function' ? p.knxFunctions[chosen.target.functionId] : undefined;
    dispatch(
      addControlLink({
        controllerId: x.id,
        target: chosen.target,
        function: keyFunctions[action],
        ...(at
          ? {
              binding: {
                ...at,
                action,
                ...(action === 'scene'
                  ? { scene: scenes?.kind === 'scenes' ? (scenes.scenes[0]?.number ?? 1) : 1 }
                  : {}),
              },
            }
          : {}),
      }),
    );
  };
  return (
    <div className="knx-add" data-testid="knx-add-command">
      {x.keys > 0 && (
        <SelectField
          label={t('knxMember.addPress')}
          testId="knx-add-press"
          value={press || '0'}
          options={presses.map(({ key, long }, i) => [
            String(i),
            `${key} · ${t(long ? 'knxMember.long' : 'knxMember.short')}`,
          ])}
          onChange={setPress}
        />
      )}
      <SelectField
        label={t('knxMember.addTarget')}
        testId="knx-add-target"
        value={to}
        options={[
          ['', t('knxMember.choose')],
          ...targets.map((o, i): [string, string] => [String(i), o.text]),
        ]}
        onChange={setTo}
      />
      {x.keys > 0 && (
        <SelectField
          label={t('knxMember.command')}
          testId="knx-add-action"
          value={action ?? ''}
          options={action ? actions.map((a) => [a, keyNames[a]]) : [['', t('knxMember.choose')]]}
          onChange={(v) => setCommand(v as KeyAction)}
        />
      )}
      <Action
        data-testid="knx-add"
        reason={chosen ? undefined : t('knxMember.chooseFirst')}
        onClick={add}
      >
        {t('knxMember.add')}
      </Action>
    </div>
  );
}

function Outputs({ of: x }: { of: KnxParticipant }) {
  const { t, p, load, device, target } = useNames();
  const roles = knxSchemeOf(p).roles;
  const control = (l: ControlLink) =>
    [
      device(l.controllerId),
      l.binding && `${l.binding.key} ${t(l.binding.long ? 'knxMember.long' : 'knxMember.short')}`,
      l.binding && keyNames[l.binding.action],
    ]
      .filter(Boolean)
      .join(' · ');
  const address = (g: GroupAddress) => (
    <Action
      key={g.id}
      small
      kind="quiet"
      data-testid="knx-output-address"
      onClick={() => showRow(`ga:${g.id}`)}
    >
      <code>{g.address}</code> {g.role ? roles[g.role].name : t(`link.function.${g.function}`)}
    </Action>
  );
  const where = (o: KnxOutput) =>
    o.element.target.kind === 'channel'
      ? o.element.span.map(channelName).join('+')
      : target(o.element.target);
  return (
    <section>
      <h5>{t('knxMember.outputsTitle')}</h5>
      <div className="knx-wide">
        <div className="table-scroll">
          <table className="knx-ga" data-testid="knx-outputs">
            <thead>
              <tr>
                <th>{t('knxMember.output')}</th>
                <th>{t('knxMember.device')}</th>
                <th>{t('knxMember.controls')}</th>
                <th>{t('knxMember.addresses')}</th>
              </tr>
            </thead>
            <tbody>
              {x.outputs.map((o) => (
                <tr key={o.element.key} data-testid="knx-output">
                  <td>{where(o)}</td>
                  <td>
                    {o.element.deviceIds.map((id) => (
                      <Action
                        key={id}
                        small
                        kind="quiet"
                        data-testid="knx-output-device"
                        hint={t('knxMember.showPlan')}
                        onClick={() => showDeviceInPlan(id, x.id)}
                      >
                        {load(id)}
                      </Action>
                    ))}
                  </td>
                  <td>
                    {o.controls.map((l) => (
                      <Action
                        key={l.id}
                        small
                        kind="quiet"
                        data-testid="knx-output-control"
                        onClick={() => showRow(l.controllerId)}
                      >
                        {control(l)}
                      </Action>
                    ))}
                    {o.functionIds.map((id) => (
                      <small key={id}>{functionName(p, id)}</small>
                    ))}
                    {o.controls.length + o.functionIds.length === 0 &&
                      (['motion', 'contact'].includes(o.element.kind) ? (
                        t('knxMember.selfSends')
                      ) : (
                        <small className="knx-issue">{t('knxMember.noControls')}</small>
                      ))}
                  </td>
                  <td>
                    {o.addresses.length ? o.addresses.map(address) : t('knxMember.noAddresses')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/**
 * Účastníci linie: přístroje v rozvaděči a řetěz kabelu od rozvaděče (M4b, Q27). Šipky pořadí
 * zamknou jako ruční, „Automaticky“ vrátí výpočet. Návrh zapojení ruční pořadí nemění.
 */
export function LineMembers(props: MembersProps & { lineId: Id; members: KnxParticipant[] }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const line = p.busLines[props.lineId];
  if (!line) return null;
  const { members, index, open, setOpen } = props;
  const shared = { index, open, setOpen };
  const inPanel = members.filter((x) => x.position === null);
  const chain = members.filter((x) => x.position !== null);
  const move = (i: number, dir: -1 | 1) => {
    const next = chain.map((x) => x.id);
    [next[i], next[i + dir]] = [next[i + dir]!, next[i]!];
    dispatch(setBusLineOrder({ lineId: line.id, order: next }));
  };
  return (
    <>
      {inPanel.length > 0 && (
        <>
          <h5>{t('knxMember.inPanel')}</h5>
          <ul className="knx-list">
            {inPanel.map((x) => (
              <Member key={x.id} of={x} testId="knx-panel-item" {...shared} />
            ))}
          </ul>
        </>
      )}
      {chain.length > 0 && (
        <div data-testid="knx-chain">
          <h5>
            {t('knx.chain.title')} ·{' '}
            <span data-testid="knx-chain-mode">
              {t(line.order ? 'knx.chain.manual' : 'knx.chain.auto')}
            </span>
            {line.order && (
              <Action
                small
                kind="quiet"
                data-testid="knx-chain-auto"
                onClick={() => dispatch(setBusLineOrder({ lineId: line.id, order: null }))}
              >
                {t('knx.chain.reset')}
              </Action>
            )}
          </h5>
          <ol className="knx-list">
            {chain.map((x, i) => (
              <Member
                key={x.id}
                of={x}
                testId="knx-chain-item"
                {...shared}
                actions={
                  chain.length > 1 && (
                    <>
                      <IconAction
                        kind="quiet"
                        small
                        icon={<ArrowUpRegular aria-hidden />}
                        label={t('knx.chain.up')}
                        data-testid="knx-chain-up"
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      />
                      <IconAction
                        kind="quiet"
                        small
                        icon={<ArrowDownRegular aria-hidden />}
                        label={t('knx.chain.down')}
                        data-testid="knx-chain-down"
                        disabled={i === chain.length - 1}
                        onClick={() => move(i, 1)}
                      />
                    </>
                  )
                }
              />
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

/** Přístroje KNX bez linie a cesta, jak je zařadit. */
export function OffLineMembers(props: MembersProps & { members: KnxParticipant[] }) {
  const { t } = useTranslation();
  const { members, ...shared } = props;
  if (members.length === 0) return null;
  return (
    <div className="knx-line" data-testid="knx-off-line">
      <h4>{t('knxMember.offLine')}</h4>
      <p className="hint">{t('knxMember.offLineHint')}</p>
      <ul className="knx-list">
        {members.map((x) => (
          <Member key={x.id} of={x} testId="knx-off-item" {...shared} />
        ))}
      </ul>
    </div>
  );
}
