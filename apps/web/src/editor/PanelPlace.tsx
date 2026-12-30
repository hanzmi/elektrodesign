import type { Id, PanelDevice } from '@ed/core';
import {
  type CircuitRow,
  type PanelDeviceLinks,
  type PanelWiring,
  type Placement,
  checkPlacement,
} from '@ed/electrical';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CABLE_TABLE, filterCables, goTo, showCircuitInPlan } from '../navigate';
import { type PanelSub, useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { SelectField } from './fields';

/** Co přístroj na místě zabere a koho posune, nebo proč tam nejde. */
export function placementText(t: TFunction, at: Placement): string {
  if (at.refusal) return at.refusal;
  const num = (n: number) => n.toLocaleString('cs-CZ');
  const span =
    at.w > 1
      ? t('panelView.span', { row: at.row + 1, from: num(at.index + 1), to: num(at.index + at.w) })
      : t('panelView.position', { row: at.row + 1, index: num(at.index + 1) });
  return at.moved.length
    ? `${span} · ${t('panelView.pushes', { list: at.moved.map((o) => o.label).join(', ') })}`
    : span;
}

/** Přesun bez myši: řada, modul a předem řečený výsledek. */
export function PlaceForm({
  pd,
  size,
  onPlace,
}: {
  pd: PanelDevice;
  size: { rows: number; perRow: number };
  onPlace: (row: number, index: number) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [row, setRow] = useState(Math.min(pd.slot?.row ?? 0, size.rows - 1));
  const [index, setIndex] = useState(pd.slot?.index ?? 0);
  const same = pd.slot?.row === row && pd.slot.index === index;
  const at = checkPlacement(p, pd, row, index, { size });
  const numbers = (n: number) =>
    Array.from({ length: n }, (_, i) => [String(i + 1), String(i + 1)] as [string, string]);
  return (
    <div className="panel-place-form" role="group" aria-label={t('panelView.place')}>
      <SelectField
        label={t('panelView.row')}
        value={String(row + 1)}
        options={numbers(size.rows)}
        testId="pd-row"
        onChange={(v) => setRow(Number(v) - 1)}
      />
      <SelectField
        label={t('panelView.fromModule')}
        value={String(index + 1)}
        options={numbers(size.perRow)}
        testId="pd-index"
        onChange={(v) => setIndex(Number(v) - 1)}
      />
      <Action
        small
        data-testid="pd-place"
        reason={
          pd.locked
            ? t('panelView.lockedPlace')
            : same
              ? t('panelView.samePlace')
              : (at.refusal ?? undefined)
        }
        onClick={() => onPlace(row, index)}
      >
        {t('panelView.move')}
      </Action>
      {!same && (
        <p
          className={at.refusal ? 'hint warn' : 'meta'}
          role="status"
          data-testid="pd-place-preview"
        >
          {placementText(t, at)}
        </p>
      )}
    </div>
  );
}

/** Související přístroje, obvody, svorky, ochrany a rozvaděče. */
export function PanelLinks({
  pd,
  links,
  rows,
  wiring,
  onSelect,
  onSub,
  onOpen,
}: {
  pd: PanelDevice;
  links: PanelDeviceLinks;
  rows: readonly CircuitRow[];
  wiring: PanelWiring | null;
  onSelect: (id: Id) => void;
  onSub: (sub: PanelSub) => void;
  onOpen: (panelId: Id, device: Id | null) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const circuits = rows.filter((r) => links.circuits.includes(r.panelDeviceId));
  const terminals = (wiring?.terminals ?? []).filter((g) => g.panelDeviceId === pd.id);
  const fed = (id: Id) =>
    Object.values(p.panels)
      .filter((x) => x.feedDeviceId === id)
      .map((x) => t('panelView.feederOf', { label: x.label || '?' }))
      .join(', ');
  const devices = (ids: readonly Id[], testId: string) =>
    ids.map((id) => (
      <Action key={id} small kind="quiet" data-testid={testId} onClick={() => onSelect(id)}>
        {p.panelDevices[id]?.label || '?'}
      </Action>
    ));
  return (
    <section className="panel-links" data-testid="pd-links">
      <h4>{t('panelView.links')}</h4>
      <dl>
        {links.above.length > 0 && (
          <>
            <dt>{t('panelView.above')}</dt>
            <dd>{devices(links.above, 'pd-link-above')}</dd>
          </>
        )}
        {links.below.length > 0 && (
          <>
            <dt>{t('panelView.below')}</dt>
            <dd>{devices(links.below, 'pd-link-below')}</dd>
          </>
        )}
        {links.panels.length > 0 && (
          <>
            <dt>{t('panelView.feedsTo')}</dt>
            <dd>
              {links.panels.map((id) => (
                <Action
                  key={id}
                  small
                  kind="quiet"
                  data-testid="pd-link-panel"
                  onClick={() => onOpen(id, null)}
                >
                  {p.panels[id]?.label || '?'}
                </Action>
              ))}
            </dd>
          </>
        )}
        {terminals.length > 0 && (
          <>
            <dt>{t('panelView.terminals')}</dt>
            <dd data-testid="pd-link-terminals">
              {terminals.map((g) => `${g.label}: ${g.conductors.join(', ')}`).join(' · ')}
            </dd>
          </>
        )}
      </dl>
      {circuits.length > 0 && (
        <ul>
          {circuits.map((r) => (
            <li key={r.circuit} data-testid="pd-link-circuit">
              <span>
                <strong>{r.circuit}</strong>{' '}
                <small>
                  {r.deviceIds.length
                    ? t('panelView.outputDevices', { n: r.deviceIds.length })
                    : fed(r.panelDeviceId) || t('circuits.reserve')}
                </small>
              </span>
              <Action
                small
                kind="quiet"
                data-testid="pd-circuit-cables"
                reason={r.cableTypes.length || r.lengthMm ? undefined : t('circuitsView.noCables')}
                onClick={() => {
                  goTo('circuits', CABLE_TABLE, { every: true });
                  filterCables({ circuit: r.circuit });
                }}
              >
                {t('circuitsView.cables')}
              </Action>
              <Action
                small
                kind="quiet"
                data-testid="pd-circuit-plan"
                reason={r.deviceIds.length ? undefined : t('circuitsView.noDevices')}
                onClick={() => showCircuitInPlan(r.panelDeviceId, r.deviceIds)}
              >
                {t('panelView.inPlan')}
              </Action>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <Action small data-testid="pd-show-schema" onClick={() => onSub('schema')}>
          {t('panelView.toSchema')}
        </Action>
        {links.circuits.length > 0 && (
          <>
            <Action small data-testid="pd-show-circuits" onClick={() => onSub('circuits')}>
              {t('panelView.toCircuits')}
            </Action>
            <Action small data-testid="pd-show-protection" onClick={() => onSub('protection')}>
              {t('panelView.toProtection')}
            </Action>
          </>
        )}
      </div>
    </section>
  );
}
