import type { Device, Id } from '@ed/core';
import {
  isExtraLowVoltage,
  ledLoad,
  cableOf,
  ledSizing,
  ledStripPowerW,
  setLedMaxDrop,
  terminalLabel,
  traceToPanel,
} from '@ed/electrical';
import { updateDevice } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { DcBars } from './DcBars';
import { OptionalNumberField } from './fields';
import { cableKey, metres, useCables } from './routing';

const num = (v: number, digits = 1) => v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** LED pásek: spotřeba na metr, délka a průřez kabelu od KNX stmívače; zdroj: potřebný výkon. */
export function LedSection(props: { device: Device }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const cables = useCables();
  const d = props.device;
  const itemOf = (code: string) => byCode.get(code) ?? null;
  const item = itemOf(d.catalogCode);
  const role = item?.led?.role;

  if (role === 'supply' || role === 'controller') {
    const load = ledLoad(p, itemOf, d.id);
    if (role === 'supply')
      return (
        <fieldset className="cable-box" data-testid="led-section">
          <legend>{t('dc.supply')}</legend>
          <OptionalNumberField
            label={t('dc.powerW')}
            value={d.supplyW ?? null}
            testId="led-supply-w"
            onCommit={(v) => dispatch(updateDevice({ id: d.id, supplyW: v }))}
          />
          <DcBars deviceId={d.id} />
        </fieldset>
      );
    if (load.strips === 0) return null;
    return (
      <p className="meta" data-testid="led-load">
        {t('led.load', { w: num(load.watts) })}
        {load.unknown > 0 && ` ${t('led.loadUnknown', { count: load.unknown })}`}
      </p>
    );
  }
  if (role !== 'strip') return null;

  const led = d.led ?? { wattsPerM: null, lengthM: null };
  const powerW = ledStripPowerW(p, itemOf, d.id);
  const size = isExtraLowVoltage(item)
    ? ledSizing(p, itemOf, (id: Id) => cables.byKey.get(cableKey(id, 'power')), d.id)
    : null;
  const terminal = traceToPanel(p, d.id).terminal;
  const limit = p.ledMaxDropPct ?? null;
  const cable = cables.byKey.get(cableKey(d.id, 'power'));
  const manualType = Boolean(cableOf(p, d.id, 'power')?.cableType);
  // průřezy kolem doporučeného; bez limitu celá řada
  const drops = size?.drops ?? [];
  return (
    <fieldset className="cable-box" data-testid="led-section">
      <legend>{t('led.title')}</legend>
      <OptionalNumberField
        label={t('led.wattsPerM')}
        value={led.wattsPerM}
        testId="led-watts"
        onCommit={(v) => dispatch(updateDevice({ id: d.id, led: { ...led, wattsPerM: v } }))}
      />
      <OptionalNumberField
        label={t('led.lengthM')}
        value={led.lengthM}
        testId="led-length"
        onCommit={(v) => dispatch(updateDevice({ id: d.id, led: { ...led, lengthM: v } }))}
      />
      {powerW !== null && (
        <p data-testid="led-power">
          {t('led.power', { w: num(powerW) })}
          {size?.currentA != null && ` · ${t('led.current', { a: num(size.currentA, 2) })}`}
        </p>
      )}
      {size && (
        <>
          <OptionalNumberField
            label={t('led.maxDrop')}
            value={limit}
            testId="led-max-drop"
            onCommit={(v) => dispatch(setLedMaxDrop({ pct: v }))}
          />
          {size.cableMm !== null && (
            <p className="meta" data-testid="led-distance">
              {terminal && size.cableMm !== null
                ? t('led.distancePanel', {
                    from: terminalLabel(p, terminal),
                    m: metres(size.cableMm),
                  })
                : t('led.distance', { m: metres(size.cableMm) })}
            </p>
          )}
          {size.gaps.map((g) => (
            <p key={g} className="hint" data-testid={`led-gap-${g}`}>
              {t(`led.gap.${g}`)}
            </p>
          ))}
          {drops.length > 0 && limit !== null && (
            <p className="led-result" data-testid="led-section-result">
              {size.recommendedMm2 !== null
                ? t('led.recommended', { mm2: num(size.recommendedMm2, 2) })
                : t('led.tooLong', { mm2: num(drops.at(-1)!.sectionMm2) })}
            </p>
          )}
          {cable?.cableType && (
            <p className="meta" data-testid="led-cable">
              {t(manualType ? 'led.cableManual' : 'led.cableAuto', { type: cable.cableType })}
            </p>
          )}
          {size.chosenPct !== null && (
            <p
              className={limit !== null && size.chosenPct > limit ? 'hint warn' : 'meta'}
              data-testid="led-chosen"
            >
              {t(limit !== null && size.chosenPct > limit ? 'led.chosenBad' : 'led.chosen', {
                pct: num(size.chosenPct),
              })}
            </p>
          )}
          {drops.length > 0 && (
            <table className="led-drops" data-testid="led-drops">
              <thead>
                <tr>
                  <th>{t('led.section')}</th>
                  <th>{t('led.drop')}</th>
                </tr>
              </thead>
              <tbody>
                {drops.map((x) => (
                  <tr
                    key={x.sectionMm2}
                    className={x.sectionMm2 === size.recommendedMm2 ? 'best' : undefined}
                  >
                    <td>{num(x.sectionMm2, 2)} mm²</td>
                    <td>
                      {num(x.dropPct)} % · {num((x.dropPct / 100) * size.voltageV, 2)} V
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {drops.length > 0 && <p className="hint">{t('led.method')}</p>}
        </>
      )}
    </fieldset>
  );
}
