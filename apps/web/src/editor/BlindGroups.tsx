import type { Id, PanelDevice } from '@ed/core';
import { channelName, isBlindActuator, updatePanelDevice } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { OptionalNumberField, SelectField } from './fields';

/**
 * Žaluziový aktor: spínací proud kanálu a jistič společného L u každého kanálu. Elektroniku
 * (svorky L a N dole) a kanály bez vlastního jističe napájí jistič z pole Napájen z.
 */
export function BlindGroups({ pd }: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const p = useProjectStore((s) => s.project);
  if (!isBlindActuator(pd)) return null;
  const count = pd.channels ?? 0;
  const own = pd.channelSupplies ?? [];
  const breakers = Object.values(p.panelDevices)
    .filter((x) => x.panelId === pd.panelId && (x.kind === 'breaker' || x.kind === 'rcbo'))
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }));
  const main = pd.supplyId ? p.panelDevices[pd.supplyId] : undefined;
  const options: [string, string][] = [
    [
      '',
      main
        ? t('panelDevice.blind.asActuator', { label: main.label })
        : t('panelDevice.blind.asActuatorNone'),
    ],
    ...breakers.map((x) => [x.id, x.label] as [string, string]),
  ];
  const setChannel = (c: number, v: string) => {
    const next = Array.from({ length: count }, (_, i) => own[i] ?? null);
    next[c] = (v || null) as Id | null;
    dispatch(updatePanelDevice({ id: pd.id, channelSupplies: next }));
  };
  return (
    <div className="blind-groups" data-testid="pd-blind-groups">
      <OptionalNumberField
        label={t('panelDevice.blind.channelMaxA')}
        value={pd.channelMaxA ?? null}
        testId="pd-blind-max"
        onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, channelMaxA: v }))}
      />
      <h4>{t('panelDevice.blind.channels')}</h4>
      <ul className="blind-group-list">
        {Array.from({ length: count }, (_, c) => (
          <li key={c} data-testid="pd-blind-channel">
            <span className="pd-port">{channelName(c + 1)}</span>
            <SelectField
              label={t('panelDevice.blind.breaker')}
              testId="pd-blind-breaker"
              value={own[c] ?? ''}
              options={options}
              onChange={(v) => setChannel(c, v)}
            />
          </li>
        ))}
      </ul>
      <p className="hint">{t('panelDevice.blind.hint')}</p>
    </div>
  );
}
