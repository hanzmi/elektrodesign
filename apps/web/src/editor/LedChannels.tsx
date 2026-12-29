import type { Id } from '@ed/core';
import { channelName, ledChannelLoads } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';

const num = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/** Zatížení kanálů LED aktoru barvami pásků; `only` omezí výpis na dané kanály (u pásku). */
export function LedChannels(props: { panelDeviceId: Id; only?: number[] }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const max = p.panelDevices[props.panelDeviceId]?.channelMaxA ?? null;
  const loads = ledChannelLoads(p, (code) => byCode.get(code) ?? null, props.panelDeviceId).filter(
    (l) => !props.only || props.only.includes(l.channel),
  );
  if (loads.length === 0) return null;
  return (
    <div data-testid="led-channels">
      <div className="table-scroll">
        <table className="led-drops">
          <thead>
            <tr>
              <th>{t('led.channel')}</th>
              <th>{t('led.channelLoad')}</th>
            </tr>
          </thead>
          <tbody>
            {loads.map((l) => (
              <tr key={l.channel} className={l.over ? 'over' : undefined}>
                <td>
                  {channelName(l.channel)}
                  {l.colors > 1 && ` · ${t(`led.colors.${l.colors}.${l.color}`)}`}
                </td>
                <td>
                  {l.watts > 0 && (
                    <>
                      {num(l.watts)} W ·{' '}
                      {max === null
                        ? `${num(l.amps)} A`
                        : t('led.channelOf', { a: num(l.amps), max: num(max) })}{' '}
                    </>
                  )}
                  {l.unknown > 0 && t('led.channelUnknown')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {loads
        .filter((l) => l.over)
        .map((l) => (
          <p key={l.channel} className="hint warn" data-testid="led-channel-over">
            {t('led.channelOver', {
              channel: channelName(l.channel),
              a: num(l.amps),
              max: num(max!),
            })}
          </p>
        ))}
      {loads.some((l) => l.unknown > 0) && <p className="hint">{t('led.channelNeedColors')}</p>}
      {max === null && (
        <p className="hint" data-testid="led-channel-no-limit">
          {t('led.channelNoLimit')}
        </p>
      )}
    </div>
  );
}
