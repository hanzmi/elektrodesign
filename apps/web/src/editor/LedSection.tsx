import { type Device, type Id, connectionOfDevice } from '@ed/core';
import {
  isExtraLowVoltage,
  isLedActuator,
  ledChannelCount,
  ledColorWattsPerM,
  ledLoad,
  cableOf,
  ledSizing,
  ledSpan,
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
import { LedChannels } from './LedChannels';
import { StripRun } from './StripRun';
import { StripSwap } from './StripSwap';
import { OptionalNumberField } from './fields';
import { cableKey, metres, useLiveCables } from './routing';

const num = (v: number, digits = 1) => v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** LED pásek: spotřeba na metr, délka a průřez kabelu od KNX stmívače; zdroj: potřebný výkon. */
export function LedSection(props: { device: Device }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const cables = useLiveCables();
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

  /** Přímé připojení prvku na přístroj v rozvaděči. */
  const directTo = (id: Id) => {
    const link = connectionOfDevice(p, id)?.to;
    return link?.kind === 'panelDevice' ? link : null;
  };
  const led: NonNullable<Device['led']> = d.led ?? { wattsPerM: null, lengthM: null };
  const powerW = ledStripPowerW(p, itemOf, d.id);
  const size = isExtraLowVoltage(item)
    ? ledSizing(p, itemOf, (id: Id) => cables.byKey.get(cableKey(id, 'power')), d.id)
    : null;
  const { path, terminal } = traceToPanel(p, d.id);
  const n = ledChannelCount(item);
  const own = led.colorWattsPerM ?? [];
  const colors = Array.from({ length: n }, (_, i) => (own.length === n ? own[i]! : null));
  const perColor = n > 1 ? ledColorWattsPerM(p, itemOf, d.id) : null;
  const setLed = (f: Partial<typeof led>) =>
    dispatch(updateDevice({ id: d.id, led: { ...led, ...f } }));
  // kanály aktoru, na kterých pásek (nebo první pásek řetězu) svítí
  const first = terminal ? [...path, d.id].find((x) => directTo(x)) : undefined;
  const to = first ? directTo(first) : null;
  const actuator = to ? p.panelDevices[to.panelDeviceId] : undefined;
  const limit = p.ledMaxDropPct ?? null;
  const cable = cables.byKey.get(cableKey(d.id, 'power'));
  const manualType = Boolean(cableOf(p, d.id, 'power')?.cableType);
  // průřezy kolem doporučeného; bez limitu celá řada
  const drops = size?.drops ?? [];
  return (
    <fieldset className="cable-box" data-testid="led-section">
      <legend>{t('led.title')}</legend>
      <StripSwap key={d.id} deviceId={d.id} />
      {n > 1 &&
        colors.map((w, i) => (
          <OptionalNumberField
            key={i}
            label={t('led.colorWatts', { color: t(`led.colors.${n}.${i}`) })}
            value={w}
            testId={`led-watts-${i + 1}`}
            onCommit={(v) => setLed({ colorWattsPerM: colors.map((x, k) => (k === i ? v : x)) })}
          />
        ))}
      {perColor ? (
        <p className="meta" data-testid="led-watts-sum">
          {t('led.wattsSum', {
            w: num(
              perColor.reduce((a, w) => a + w, 0),
              2,
            ),
          })}
        </p>
      ) : (
        <OptionalNumberField
          label={t(n > 1 ? 'led.wattsTotal' : 'led.wattsPerM')}
          value={led.wattsPerM}
          testId="led-watts"
          onCommit={(v) => setLed({ wattsPerM: v })}
        />
      )}
      {n > 1 && !perColor && led.wattsPerM && colors.every((w) => w === null) && (
        <button
          data-testid="led-split"
          onClick={() =>
            setLed({
              colorWattsPerM: colors.map(() => Math.round((led.wattsPerM! / n) * 1000) / 1000),
            })
          }
        >
          {t('led.split')}
        </button>
      )}
      <OptionalNumberField
        label={t('led.lengthM')}
        value={led.lengthM}
        testId="led-length"
        onCommit={(v) => setLed({ lengthM: v })}
      />
      {powerW !== null && (
        <p data-testid="led-power">
          {t(n > 1 ? 'led.powerAll' : 'led.power', { w: num(powerW) })}
          {size?.currentA != null &&
            ` · ${t(n > 1 ? 'led.currentCommon' : 'led.current', { a: num(size.currentA, 2) })}`}
        </p>
      )}
      <StripRun
        device={d}
        itemOf={itemOf}
        led={led}
        setLed={(next) => dispatch(updateDevice({ id: d.id, led: next }))}
      />
      {to && actuator && isLedActuator(actuator) && (
        <LedChannels panelDeviceId={actuator.id} only={ledSpan(to, n)} />
      )}
      {size && (
        <>
          <LedDropField />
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
          {size.chosenByColor && (
            <ul className="meta led-colors" data-testid="led-color-drops">
              {size.chosenByColor.map((x, i) => (
                <li key={i}>
                  {t('led.colorDrop', {
                    color: t(`led.colors.${n}.${i}`),
                    pct: num(x),
                    v: num((x / 100) * size.voltageV, 2),
                  })}
                </li>
              ))}
            </ul>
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
          {drops.length > 0 && (
            <p className="hint" data-testid="led-method">
              {t(size.byColor ? 'led.methodColors' : 'led.method')}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}

export function LedDropField({ project = false }: { project?: boolean }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  return (
    <OptionalNumberField
      label={t(project ? 'electroSettings.ledDrop' : 'led.maxDrop')}
      value={p.ledMaxDropPct ?? null}
      above={0}
      below={100}
      testId={project ? 'project-led-max-drop' : 'led-max-drop'}
      onCommit={(v) => dispatch(setLedMaxDrop({ pct: v }))}
    />
  );
}
