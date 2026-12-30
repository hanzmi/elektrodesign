import type { Id } from '@ed/core';
import { type DcSource, dcBalance, dcShort } from '@ed/electrical';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';

function useDcBalance() {
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  return useMemo(() => dcBalance(p, (code) => byCode.get(code) ?? null), [p, byCode]);
}

const num = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 0 });

function Bar(props: {
  voltageV: number;
  value: Pick<DcSource, 'needW' | 'installedW' | 'unrated'>;
  short: boolean;
}) {
  const { t } = useTranslation();
  const { needW, installedW, unrated } = props.value;
  const fill = installedW > 0 ? Math.min(1, needW / installedW) : needW > 0 ? 1 : 0;
  const texts = { v: num(props.voltageV), need: num(needW), have: num(installedW) };
  return (
    <div
      className={`dc-bar${props.short ? ' short' : ''}${unrated > 0 ? ' unrated' : ''}`}
      data-testid={`dc-bar-${props.voltageV}`}
      title={t('dc.bar', texts)}
    >
      <strong>{t('dc.volts', texts)}</strong>
      <span
        className="bar"
        role="meter"
        aria-label={t('dc.bar', texts)}
        aria-valuemin={0}
        aria-valuemax={Math.max(installedW, needW)}
        aria-valuenow={needW}
      >
        <span style={{ width: `${100 * fill}%` }} />
      </span>
      <span className="dc-watts">{t('dc.watts', texts)}</span>
    </div>
  );
}

/**
 * Potřeba LED pásků proti výkonu zdrojů po napětích, jen tam, kde zdroje jsou: `panelId` zdroje na
 * liště rozvaděče, `deviceId` jeden zdroj v místnosti.
 */
export function DcBars(props: { panelId?: Id; deviceId?: Id }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const balance = useDcBalance();
  const { panelId, deviceId } = props;

  const notes = (
    s: Pick<DcSource, 'needW' | 'installedW' | 'unrated' | 'unknown'> & { v: number },
  ) =>
    [
      dcShort(s) &&
        (s.installedW === 0 && s.unrated === 0
          ? t('dc.missing', { v: num(s.v) })
          : t('dc.shortBy', { w: num(s.needW - s.installedW) })),
      !dcShort(s) && s.unrated === 0 && t('dc.free', { w: num(s.installedW - s.needW) }),
      s.unrated > 0 && t('dc.unrated', { count: s.unrated }),
      s.unknown > 0 && t('dc.unknown', { count: s.unknown }),
    ]
      .filter(Boolean)
      .join(' · ');

  const own = balance.voltages
    .flatMap((v) => v.sources)
    .filter((s) => (s.at.kind === 'panel' ? s.at.panelId === panelId : s.at.deviceId === deviceId));
  const noVoltage = balance.noVoltage.filter((id) => p.panelDevices[id]?.panelId === panelId);
  if (own.length === 0 && noVoltage.length === 0) return null;
  return (
    <div className="dc-bars" data-testid="dc-bars">
      {own.map((s) => (
        <div key={s.voltageV}>
          <Bar voltageV={s.voltageV} value={s} short={dcShort(s)} />
          <span className={dcShort(s) ? 'hint warn' : 'meta'} data-testid="dc-note">
            {notes({ ...s, v: s.voltageV })}
          </span>
        </div>
      ))}
      {noVoltage.map((id) => (
        <span key={id} className="hint warn">
          {t('dc.noVoltage', { label: p.panelDevices[id]!.label || '?' })}
        </span>
      ))}
      {/* nepřipojené pásky by jinak v součtu tiše chyběly */}
      {panelId && own.length > 0 && balance.loose > 0 && (
        <span className="meta">{t('dc.loose', { count: balance.loose })}</span>
      )}
    </div>
  );
}
