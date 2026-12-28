import type { Device, StripSpec } from '@ed/core';
import {
  type CutPlan,
  type ItemOf,
  profilePurchase,
  setStripSpec,
  stripPurchase,
  stripRun,
} from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { OptionalNumberField, TextField } from './fields';
import { toNumber } from '../ui/number';

const num = (v: number, digits = 1) => v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const NUMBERS = [
  'maxRunM',
  'rollM',
  'cutMm',
  'reserveMm',
  'loopOhmPerM',
  'forwardV',
] as const satisfies (keyof StripSpec)[];

/** Napájení pásku po délce, montážní díly a dělení rolí a profilů. */
export function StripRun(props: {
  device: Device;
  itemOf: ItemOf;
  led: NonNullable<Device['led']>;
  setLed: (led: NonNullable<Device['led']>) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { device: d, led, itemOf } = props;
  const spec = p.stripSpecs?.[d.catalogCode] ?? {};
  const run = stripRun(p, itemOf, d.id);
  if (!run) return null;
  const setSpec = <K extends keyof StripSpec>(key: K, value: StripSpec[K] | null) => {
    const next = { ...spec };
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
    dispatch(setStripSpec({ code: d.catalogCode, spec: Object.keys(next).length ? next : null }));
  };
  const setLed = (change: (x: typeof led) => void) => {
    const next = { ...led };
    change(next);
    props.setLed(next);
  };
  const buy = stripPurchase(p, itemOf).find((x) => x.code === d.catalogCode);
  const sticks = profilePurchase(p, itemOf).find((x) => x.stickM === led.profile?.stickM);
  const missing = run.gaps.filter((g) => g !== 'length' && g !== 'power');
  const bright = run.profile.map((x) => x.brightnessPct);
  return (
    <div data-testid="strip-run">
      <h4>{t('strip.title')}</h4>
      <Check
        label={t('strip.both')}
        checked={led.feed === 'both'}
        testId="strip-both"
        onChange={(on) =>
          setLed((x) => {
            if (on) x.feed = 'both';
            else delete x.feed;
          })
        }
      />
      {run.length !== 'unknown' && (
        <p className={run.length === 'over' ? 'hint warn' : 'meta'} data-testid="strip-length">
          {t(run.length === 'over' ? 'strip.over' : 'strip.ok', {
            m: num(run.reachM!, 2),
            max: num(run.maxRunM!, 2),
          })}
          {run.bothHelps !== null && ` ${t(run.bothHelps ? 'strip.bothHelps' : 'strip.split')}`}
        </p>
      )}
      {run.dropPct !== null && (
        <p data-testid="strip-drop">
          {t('strip.drop', {
            pct: num(run.dropPct),
            v: num((run.dropPct / 100) * run.voltageV, 2),
          })}
          {run.minBrightnessPct !== null &&
            ` · ${t('strip.brightness', { pct: num(run.minBrightnessPct, 0) })}`}
        </p>
      )}
      {run.minBrightnessPct !== null && (
        <svg
          className="strip-bar"
          viewBox={`0 0 ${bright.length} 4`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t('strip.brightness', { pct: num(run.minBrightnessPct, 0) })}
        >
          {bright.map((b, i) => (
            <rect key={i} x={i} width={1.05} height={4} fill="#d99a00" opacity={(b ?? 0) / 100} />
          ))}
        </svg>
      )}
      {missing.length > 0 && (
        <p className="hint">
          {t('strip.missing', { list: missing.map((g) => t(`strip.gap.${g}`)).join(', ') })}
        </p>
      )}
      <details>
        <summary data-testid="strip-spec">{t('strip.spec')}</summary>
        {NUMBERS.map((key) => (
          <OptionalNumberField
            key={key}
            label={t(`strip.${key}`)}
            value={spec[key] ?? null}
            testId={`strip-${key}`}
            onCommit={(v) => setSpec(key, v)}
          />
        ))}
        <TextField
          label={t('strip.offcuts')}
          value={(spec.offcutsMm ?? []).map((v) => num(v / 1000, 3)).join('; ')}
          testId="strip-offcuts"
          onCommit={(text) => {
            const values = text
              .split(';')
              .map((x) => Math.round(toNumber(x) * 1000))
              .filter((x) => x > 0);
            setSpec('offcutsMm', values.length ? values : null);
          }}
        />
      </details>
      <details>
        <summary data-testid="strip-mounting">{t('strip.mounting')}</summary>
        <OptionalNumberField
          label={t('strip.stickM')}
          value={led.profile?.stickM ?? null}
          testId="strip-stick"
          onCommit={(v) =>
            setLed((x) => {
              if (v && v > 0) x.profile = { stickM: v, diffuser: led.profile?.diffuser ?? true };
              else delete x.profile;
            })
          }
        />
        {led.profile && (
          <Check
            label={t('strip.diffuser')}
            checked={led.profile.diffuser}
            testId="strip-diffuser"
            onChange={(diffuser) =>
              setLed((x) => {
                x.profile = { ...led.profile!, diffuser };
              })
            }
          />
        )}
        <Check
          label={t('strip.connectors')}
          checked={led.connectors === true}
          testId="strip-connectors"
          onChange={(on) =>
            setLed((x) => {
              if (on) x.connectors = true;
              else delete x.connectors;
            })
          }
        />
      </details>
      {buy?.plan && (
        <details>
          <summary data-testid="strip-buy">
            {t('strip.rolls', { n: buy.plan.units, m: num(buy.spec.rollM!) })}
          </summary>
          <Cuts plan={buy.plan} />
          {buy.splicedRolls !== null && buy.splicedRolls < buy.plan.units && (
            <p className="meta">{t('strip.spliced', { n: buy.splicedRolls })}</p>
          )}
          {buy.unlitMm > 0 && (
            <p className="meta">{t('strip.unlit', { mm: num(buy.unlitMm, 0) })}</p>
          )}
          {buy.missing > 0 && <p className="hint">{t('strip.noLength', { n: buy.missing })}</p>}
        </details>
      )}
      {sticks && (
        <details>
          <summary data-testid="strip-sticks">
            {t('strip.sticks', { n: sticks.plan.units, m: num(sticks.stickM) })}
          </summary>
          <Cuts plan={sticks.plan} />
        </details>
      )}
    </div>
  );
}

function Check(props: {
  label: string;
  checked: boolean;
  testId: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="strip-check">
      <input
        type="checkbox"
        checked={props.checked}
        data-testid={props.testId}
        onChange={(e) => props.onChange(e.target.checked)}
      />{' '}
      {props.label}
    </label>
  );
}

function Cuts({ plan }: { plan: CutPlan<Device['id']> }) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  return (
    <>
      <ol className="meta">
        {plan.bins.map((b, i) => (
          <li key={i}>
            {b.stock === 'offcut' && `${t('strip.offcut', { m: num(b.mm / 1000, 2) })}: `}
            {b.pieces
              .map((x) => `${num(x.mm / 1000, 3)} m ${p.devices[x.id]?.label ?? ''}`.trim())
              .join(' + ')}
            {` · ${t('strip.left', { m: num(b.leftMm / 1000, 2) })}`}
          </li>
        ))}
      </ol>
      {!plan.optimal && <p className="hint">{t('strip.estimate')}</p>}
    </>
  );
}
