import type { ChannelSupply, Id, PanelDevice } from '@ed/core';
import { channelGroups, channelName, isBlindActuator, updatePanelDevice } from '@ed/electrical';
import { Button } from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { OptionalNumberField, SelectField } from './fields';

/**
 * Žaluziový aktor: napájení elektroniky, spínací proud kanálu a skupiny kanálů s vlastním
 * jističem (každá skupina má společné L, např. C1–C4 z FA14 a C5–C8 z FA15).
 */
export function BlindGroups({ pd }: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const p = useProjectStore((s) => s.project);
  if (!isBlindActuator(pd)) return null;
  const count = pd.channels ?? 0;
  const extra = pd.channelSupplies ?? [];
  const breakers = Object.values(p.panelDevices)
    .filter((x) => x.panelId === pd.panelId && (x.kind === 'breaker' || x.kind === 'rcbo'))
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }));
  const set = (channelSupplies: ChannelSupply[]) =>
    dispatch(updatePanelDevice({ id: pd.id, channelSupplies }));
  const groups = channelGroups(p, pd);
  const span = (channels: number[]) =>
    channels.length > 1
      ? `${channelName(channels[0]!)}–${channelName(channels.at(-1)!)}`
      : channelName(channels[0] ?? 1);
  const last = extra.at(-1)?.fromChannel ?? 1;
  // nová skupina rozdělí poslední skupinu napůl
  const next = last + Math.max(1, Math.ceil((count - last + 1) / 2));
  return (
    <div className="blind-groups" data-testid="pd-blind-groups">
      <label className="check">
        <input
          type="checkbox"
          data-testid="pd-mains-powered"
          checked={pd.mainsPowered ?? false}
          onChange={(e) =>
            dispatch(updatePanelDevice({ id: pd.id, mainsPowered: e.target.checked }))
          }
        />
        {t('panelDevice.blind.mainsPowered')}
      </label>
      <OptionalNumberField
        label={t('panelDevice.blind.channelMaxA')}
        value={pd.channelMaxA ?? null}
        testId="pd-blind-max"
        onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, channelMaxA: v }))}
      />
      <h4>{t('panelDevice.blind.groups')}</h4>
      <ul className="blind-group-list">
        <li data-testid="pd-blind-group">
          <span className="pd-port">{span(groups[0]?.channels ?? [1])}</span>
          <span className="meta">
            {groups[0]?.supply
              ? t('panelDevice.blind.firstGroup', { label: groups[0].supply.label })
              : t('panelDevice.blind.firstGroupNone')}
          </span>
        </li>
        {extra.map((g, i) => (
          <li key={i} data-testid="pd-blind-group">
            <span className="pd-port">{span(groups[i + 1]?.channels ?? [g.fromChannel])}</span>
            <SelectField
              label={t('panelDevice.blind.from')}
              testId="pd-blind-from"
              value={String(g.fromChannel)}
              options={Array.from({ length: Math.max(0, count - 1) }, (_, c) => [
                String(c + 2),
                channelName(c + 2),
              ])}
              onChange={(v) =>
                set(extra.map((x, j) => (j === i ? { ...x, fromChannel: Number(v) } : x)))
              }
            />
            <SelectField
              label={t('panelDevice.blind.breaker')}
              testId="pd-blind-breaker"
              value={g.supplyId ?? ''}
              options={[['', '—'], ...breakers.map((x) => [x.id, x.label] as [string, string])]}
              onChange={(v) =>
                set(
                  extra.map((x, j) => (j === i ? { ...x, supplyId: (v || null) as Id | null } : x)),
                )
              }
            />
            <Button
              size="small"
              appearance="subtle"
              data-testid="pd-blind-remove"
              onClick={() => set(extra.filter((_, j) => j !== i))}
            >
              {t('panelDevice.blind.remove')}
            </Button>
          </li>
        ))}
      </ul>
      {next <= count && (
        <Button
          size="small"
          data-testid="pd-blind-add"
          onClick={() => set([...extra, { fromChannel: next, supplyId: null }])}
        >
          {t('panelDevice.blind.add')}
        </Button>
      )}
      <p className="hint">{t('panelDevice.blind.hint')}</p>
    </div>
  );
}
