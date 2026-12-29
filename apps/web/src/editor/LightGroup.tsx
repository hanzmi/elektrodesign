import type { Id } from '@ed/core';
import { type planStripLinks, channelName, stripFeeds } from '@ed/electrical';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import type { roomLighting } from '../roomLighting';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';

type Light = ReturnType<typeof roomLighting>['lights'][number];
type Plan = ReturnType<typeof planStripLinks>;

const fmt = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 1 });

/**
 * Tři různé věci vedle sebe: úsek pásku, společné světlo a kanál, který ho doopravdy napájí.
 * Spojení i rozdělení nejdřív ukáže dopad na zapojení.
 */
export function LightGroup(props: {
  /** Číslo světla v mapě. */
  no: (id: Id) => number;
  parts: Light[];
  peers: Light[];
  /** Všechny úseky světla, do kterého pásek patří. */
  members: (l: Light) => Light[];
  linksFor: (list: Light[]) => Plan;
  onJoin: (target: Id, wire: boolean) => void;
  onSplit: () => void;
  onWire: (plan: Plan) => void;
}) {
  const { t } = useTranslation();
  const { parts, no } = props;
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const itemOf = (code: string) => byCode.get(code) ?? null;
  const [target, setTarget] = useState<Id | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [wire, setWire] = useState(true);
  const { feeds, state, others, overlaps } = stripFeeds(
    p,
    itemOf,
    parts.map((l) => l.d.id),
  );
  const feedName = (to: (typeof feeds)[number]['to']) =>
    to === null
      ? t('lux.group.noFeed')
      : to.kind === 'panel'
        ? t('lux.group.panel', {
            name: p.panelDevices[to.panelDeviceId]?.label ?? '',
            channels: to.channels.map(channelName).join(' + '),
          })
        : t(`lux.group.${to.kind}`, {
            name:
              p.devices[to.deviceId]?.label ||
              itemOf(p.devices[to.deviceId]?.catalogCode ?? '')?.name,
          });
  const watts = (list: Light[]) => fmt(list.reduce((v, l) => v + l.length * l.light.watts, 0));
  const names = (ids: Id[]) =>
    ids.map((id) => p.devices[id]?.label || p.devices[id]?.catalogCode).join(', ');
  const locked = parts.some((l) => l.d.locked);
  const wiring = parts.length > 1 ? props.linksFor(parts) : null;
  const other = props.peers.find((l) => l.d.id === target);
  const joined = other ? [...props.members(other), ...parts] : [];
  const plan = other ? props.linksFor(joined) : null;
  const link = (l: Plan['links'][number]) =>
    t('lux.group.link', { a: no(l.deviceId), b: no(l.to.deviceId) });
  const manual = parts.some((l) => l.d.lightGroupId);
  return (
    <section className="lux-part" data-testid="lux-group">
      <h4>{t('lux.group.title')}</h4>
      {parts.length > 1 && <p>{t('lux.group.common', { count: parts.length, w: watts(parts) })}</p>}
      <ul>
        {feeds.map((f) => {
          const l = parts.find((x) => x.d.id === f.id)!;
          return (
            <li key={f.id} data-testid="lux-segment">
              <b>{t('lux.group.segment', { n: no(f.id) })}</b> · {fmt(l.length)} m · {watts([l])} W
              <small>
                {t('lux.group.feed')}: {feedName(f.to)}
                {f.behind && parts.some((x) => x.d.id === f.behind)
                  ? ` · ${t('lux.group.behind', { n: no(f.behind) })}`
                  : ''}
              </small>
            </li>
          );
        })}
      </ul>
      {(state === 'conflict' || (state === 'missing' && !wiring?.links.length)) && (
        <p role="alert" data-testid="lux-feed-alert">
          {t(`lux.group.state.${state}`)}
        </p>
      )}
      {others.length > 0 && <p>{t('lux.group.others', { names: names(others) })}</p>}
      {overlaps.length > 0 && (
        <p role="alert">{t('lux.group.overlaps', { names: names(overlaps) })}</p>
      )}
      {wiring && (
        <p>
          {wiring.error ||
            t(
              wiring.links.length
                ? 'lux.group.unlinked'
                : wiring.powered
                  ? 'lux.group.powered'
                  : 'lux.group.unpowered',
            )}
        </p>
      )}
      {!locked && !other && !splitting && (
        <>
          {wiring && wiring.links.length > 0 && (
            <button onClick={() => props.onWire(wiring)}>{t('lux.group.wire')}</button>
          )}
          {props.peers.length > 0 && (
            <select
              aria-label={t('lux.group.join')}
              value=""
              onChange={(e) => setTarget(e.target.value as Id)}
            >
              <option disabled value="">
                {t('lux.group.joinPick')}
              </option>
              {props.peers.map((l) => (
                <option key={l.d.id} value={l.d.id}>
                  {no(l.d.id)}. {l.d.label || t('led.title')} · {fmt(l.length)} m
                </option>
              ))}
            </select>
          )}
          {parts.length > 1 && manual && (
            <button onClick={() => setSplitting(true)}>{t('lux.group.split')}</button>
          )}
        </>
      )}
      {other && plan && (
        <div className="lux-impact" data-testid="lux-impact">
          <strong>
            {t('lux.group.joinTitle', { list: joined.map((l) => no(l.d.id)).join(' + ') })}
          </strong>
          <p>{t('lux.group.common', { count: joined.length, w: watts(joined) })}</p>
          <label>
            <input type="checkbox" checked={wire} onChange={(e) => setWire(e.target.checked)} />{' '}
            {t('lux.group.withWire')}
          </label>
          {!wire ? (
            <p>{t('lux.group.previewOnly')}</p>
          ) : plan.error ? (
            <p role="alert">
              {plan.error} {t('lux.group.errorHint')}
            </p>
          ) : plan.links.length ? (
            <ul>
              {plan.links.map((l) => (
                <li key={l.deviceId}>{link(l)}</li>
              ))}
            </ul>
          ) : (
            <p>{t('lux.group.sameWire')}</p>
          )}
          <Action
            small
            kind="primary"
            disabled={wire && !!plan.error}
            onClick={() => props.onJoin(other.d.id, wire)}
          >
            {t('lux.group.joinApply')}
          </Action>
          <Action small onClick={() => setTarget(null)}>
            {t('link.cancel')}
          </Action>
        </div>
      )}
      {splitting && (
        <div className="lux-impact" data-testid="lux-impact">
          <strong>
            {t('lux.group.splitTitle', { list: parts.map((l) => no(l.d.id)).join(', ') })}
          </strong>
          <p>{t('lux.group.splitWire')}</p>
          {state === 'shared' && <p>{t('lux.group.splitShared')}</p>}
          <Action small kind="primary" onClick={props.onSplit}>
            {t('lux.group.splitApply')}
          </Action>
          <Action small onClick={() => setSplitting(false)}>
            {t('link.cancel')}
          </Action>
        </div>
      )}
    </section>
  );
}
