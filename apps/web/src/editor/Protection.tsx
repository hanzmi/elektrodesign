import {
  type DeviceProtectionPatch,
  type Id,
  type PanelDevice,
  type SpdType,
  type SupplyValue,
  type ValueBasis,
  SPD_TYPES,
  VALUE_BASES,
  deviceProtectionPatch,
  protectionSettingsPatch,
} from '@ed/core';
import {
  type BreakerProtection,
  type ProtectionGap,
  type ProtectionStatus,
  type SpdProtection,
  RESISTIVITY_SOURCE,
  TRIP_SOURCE,
  protectionReport,
  protectionSettings,
  setDeviceProtection,
  setProtection,
} from '@ed/electrical';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { useCableTable, useRoutingOptions } from './routing';

const num = (v: number | null, digits = 2) =>
  v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Smyčka, zkratové proudy, selektivita a SPD: výsledky, údaje o síti a doklady k přístrojům. */
export function Protection(props: {
  panelId: Id;
  selected: Id | null;
  onSelect: (id: Id) => void;
}) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const { itemOf, profile } = useRoutingOptions();
  const { rows: cables } = useCableTable();
  const report = useMemo(
    () => protectionReport(p, { itemOf, profile, cables }),
    [p, itemOf, profile, cables],
  );
  const badge = (status: ProtectionStatus, missing: ProtectionGap[]) => (
    <>
      <strong className={`sizing-${status}`}>{t(`protection.status.${status}`)}</strong>
      {missing.length > 0 && (
        <div className="meta">
          {t(status === 'unverified' ? 'protection.unverified' : 'sizing.missing')}{' '}
          {missing.map((g) => t(`protection.gap.${g}`)).join(', ')}
        </div>
      )}
    </>
  );
  const row = (id: Id, label: string, testId: string, cells: ReactNode) => (
    <tr
      key={id}
      data-testid={testId}
      data-label={label}
      className={props.selected === id ? 'selected' : ''}
      onClick={() => props.onSelect(id)}
    >
      <td>
        <button className="linklike" aria-pressed={props.selected === id}>
          {label}
        </button>
      </td>
      {cells}
    </tr>
  );
  const breakerRow = (b: BreakerProtection) => {
    const { loop, breaking, selectivity } = b;
    return row(
      b.panelDeviceId,
      b.label,
      'protection-breaker',
      <>
        <td>{b.rating}</td>
        <td data-testid="protection-loop" data-status={loop?.status}>
          {loop ? (
            <>
              {badge(loop.status, loop.missing)}
              {loop.basis && <div className="meta">{t(`protection.basis.${loop.basis}`)}</div>}
              {loop.calculatedOhm !== null && (
                <div className="meta">
                  {t(loop.complete ? 'protection.calculated' : 'protection.partial', {
                    z: num(loop.calculatedOhm),
                    max: num(loop.maxOhm),
                  })}
                </div>
              )}
              {loop.measuredOhm !== null && (
                <div className="meta">
                  {t('protection.measured', {
                    z: num(loop.measuredOhm),
                    max: num(loop.maxMeasuredOhm),
                  })}
                </div>
              )}
              {loop.tripA !== null && (
                <div className="meta">
                  {t('protection.trip', { ia: num(loop.tripA), ik: num(loop.ikMinA, 0) })}
                </div>
              )}
              {loop.shortCircuitSlow && <div className="meta">{t('protection.rcdOnly')}</div>}
            </>
          ) : (
            t('protection.unused')
          )}
        </td>
        <td data-testid="protection-breaking" data-status={breaking.status}>
          {badge(breaking.status, breaking.missing)}
          <div className="meta">
            {t(breaking.exact ? 'protection.breaking' : 'protection.breakingBound', {
              ka: num(breaking.breakingKa),
              ik: num(breaking.ikMaxKa),
            })}
          </div>
          {breaking.backupKa !== null && (
            <div className="meta">{t('protection.backup', { ka: num(breaking.backupKa) })}</div>
          )}
        </td>
        <td data-testid="protection-selectivity" data-status={selectivity.status}>
          {badge(selectivity.status, selectivity.missing)}
          {selectivity.upstreamId && (
            <div className="meta">
              {t('protection.above', { label: selectivity.upstream ?? t('loads.main') })}
              {selectivity.limitKa !== null &&
                ` · ${t('protection.upTo', { ka: num(selectivity.limitKa) })}`}
            </div>
          )}
        </td>
      </>,
    );
  };
  const spdRow = (s: SpdProtection) =>
    row(
      s.panelDeviceId,
      s.label,
      'protection-spd',
      <>
        <td>{s.data?.type ?? '—'}</td>
        <td data-testid="protection-spd-status" data-status={s.status}>
          {badge(s.status, s.missing)}
          {s.failed.length > 0 && (
            <div className="meta">
              {s.failed.map((f) => t(`protection.failed.${f}`)).join(', ')}
            </div>
          )}
        </td>
        <td>
          {num(s.fuseA)} / {num(s.data?.maxFuseA ?? null)}
        </td>
        <td>
          {num(s.ikMaxKa)} / {num(s.data?.isccrKa ?? null)}
        </td>
        <td>{s.upstream ?? '—'}</td>
      </>,
    );
  const breakers = report.breakers.filter((b) => b.panelId === props.panelId);
  const spds = report.spds.filter((s) => s.panelId === props.panelId);
  const breaker = breakers.find((b) => b.panelDeviceId === props.selected);
  const spd = spds.find((s) => s.panelDeviceId === props.selected);
  const pd = props.selected ? p.panelDevices[props.selected] : undefined;
  const form = { key: pd && `${pd.id}/${JSON.stringify(pd.protection ?? null)}/${pd.breakingKa}` };

  return (
    <section data-testid="protection" className="loads">
      <p className="hint">{t('protection.intro')}</p>
      <SupplyFields /> <h3>{t('protection.breakers')}</h3>
      {breakers.length === 0 ? (
        <p className="hint">{t('protection.noBreakers')}</p>
      ) : (
        <div className="table-scroll">
          <table className="circuit-table" data-testid="protection-breakers">
            <thead>
              <tr>
                <th>{t('circuits.circuit')}</th>
                <th>{t('protection.rating')}</th>
                <th>{t('protection.loop')}</th>
                <th>{t('protection.breakingTitle')}</th>
                <th>{t('protection.selectivity')}</th>
              </tr>
            </thead>
            <tbody>{breakers.map(breakerRow)}</tbody>
          </table>
        </div>
      )}
      <h3>{t('protection.spds')}</h3>
      {spds.length === 0 ? (
        <p className="hint">{t('protection.noSpds')}</p>
      ) : (
        <div className="table-scroll">
          <table className="circuit-table" data-testid="protection-spds">
            <thead>
              <tr>
                <th>{t('protection.device')}</th>
                <th>{t('protection.spdType')}</th>
                <th>{t('protection.result')}</th>
                <th>{t('protection.fuse')}</th>
                <th>{t('protection.isccr')}</th>
                <th>{t('protection.spdAbove')}</th>
              </tr>
            </thead>
            <tbody>{spds.map(spdRow)}</tbody>
          </table>
        </div>
      )}
      {pd && breaker && <BreakerForm key={form.key} pd={pd} label={breaker.label} row={breaker} />}
      {pd && spd && <SpdForm key={form.key} pd={pd} row={spd} />}
      {!breaker && !spd && breakers.length + spds.length > 0 && (
        <p className="hint">{t('protection.pick')}</p>
      )}
      <details className="sizing-method">
        <summary>{t('sizing.method')}</summary>
        <ul className="sizing-inputs">
          {(
            [
              'loop',
              'measured',
              'short',
              'breaking',
              'selectivity',
              'spd',
              'unverified',
              'scope',
            ] as const
          ).map((k) => (
            <li key={k}>{t(`protection.methodology.${k}`)}</li>
          ))}
        </ul>
        <p className="hint">
          {t('protection.sources', { resistivity: RESISTIVITY_SOURCE, trip: TRIP_SOURCE })}
        </p>
      </details>
    </section>
  );
}

/** Část formuláře, která se ukládá najednou: hodnota bez zdroje se neuloží. */
function Part(props: {
  title: string;
  testId: string;
  pd: PanelDevice;
  /** Null = zadání není úplné. */
  changes: DeviceProtectionPatch | null;
  clear: DeviceProtectionPatch | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { dispatch } = useProjectStore();
  const valid = props.changes !== null && deviceProtectionPatch.safeParse(props.changes).success;
  const save = (changes: DeviceProtectionPatch) =>
    dispatch(setDeviceProtection({ panelDeviceId: props.pd.id, changes }));
  return (
    <fieldset disabled={props.pd.locked}>
      <legend>{props.title}</legend>
      {props.children}
      <div>
        <button
          disabled={!valid}
          data-testid={`${props.testId}-save`}
          onClick={() => props.changes && save(props.changes)}
        >
          {t('protection.save')}
        </button>
        {props.clear && (
          <button data-testid={`${props.testId}-clear`} onClick={() => save(props.clear!)}>
            {t('protection.clear')}
          </button>
        )}
      </div>
    </fieldset>
  );
}

function BreakerForm({
  pd,
  label,
  row,
}: {
  pd: PanelDevice;
  label: string;
  row: BreakerProtection;
}) {
  const { t } = useTranslation();
  const own = pd.protection;
  const [ohm, setOhm] = useState(own?.measuredLoop?.ohm ?? null);
  const [ohmSource, setOhmSource] = useState(own?.measuredLoop?.source ?? '');
  const [kaSource, setKaSource] = useState(own?.breaking?.source ?? '');
  const [full, setFull] = useState(own?.upstream?.selectiveToKa === null);
  const [limit, setLimit] = useState(own?.upstream?.selectiveToKa ?? null);
  const [backup, setBackup] = useState(own?.upstream?.backupKa ?? null);
  const [upSource, setUpSource] = useState(own?.upstream?.source ?? '');
  const { upstreamId, upstream } = row.selectivity;
  return (
    <div data-testid="protection-form">
      <h3>{t('protection.documents', { label })}</h3>
      {pd.locked && <p className="hint">{t('protection.locked')}</p>}
      <div className="cables-settings">
        <Part
          title={t('protection.measurement')}
          testId="protection-measured"
          pd={pd}
          changes={ohm === null ? null : { measuredLoop: { ohm, source: ohmSource } }}
          clear={own?.measuredLoop ? { measuredLoop: null } : null}
        >
          <OptionalNumberField
            label={t('protection.measuredOhm')}
            value={ohm}
            testId="protection-measured-ohm"
            onCommit={setOhm}
          />
          <TextField
            label={t('protection.measuredSource')}
            value={ohmSource}
            testId="protection-measured-source"
            onCommit={setOhmSource}
          />
        </Part>
        <Part
          title={t('protection.breakingTitle')}
          testId="protection-ka"
          pd={pd}
          changes={
            pd.breakingKa === null ? null : { breaking: { ka: pd.breakingKa, source: kaSource } }
          }
          clear={own?.breaking ? { breaking: null } : null}
        >
          <p className="hint">
            {pd.breakingKa === null
              ? t('protection.breakingEmpty')
              : t('protection.breakingValue', { ka: num(pd.breakingKa) })}
          </p>
          <TextField
            label={t('protection.source')}
            value={kaSource}
            testId="protection-ka-source"
            onCommit={setKaSource}
          />
        </Part>
        {upstreamId && (
          <Part
            title={t('protection.above', { label: upstream ?? t('loads.main') })}
            testId="protection-upstream"
            pd={pd}
            changes={
              !full && limit === null
                ? null
                : {
                    upstream: {
                      id: upstreamId,
                      selectiveToKa: full ? null : limit,
                      backupKa: backup,
                      source: upSource,
                    },
                  }
            }
            clear={own?.upstream ? { upstream: null } : null}
          >
            <SelectField
              label={t('protection.selectivity')}
              value={full ? 'full' : 'limit'}
              testId="protection-upstream-kind"
              options={[
                ['limit', t('protection.partialSelectivity')],
                ['full', t('protection.fullSelectivity')],
              ]}
              onChange={(v) => setFull(v === 'full')}
            />
            {!full && (
              <OptionalNumberField
                label={t('protection.selectiveTo')}
                value={limit}
                testId="protection-upstream-limit"
                onCommit={setLimit}
              />
            )}
            <OptionalNumberField
              label={t('protection.backupKa')}
              value={backup}
              testId="protection-upstream-backup"
              onCommit={setBackup}
            />
            <TextField
              label={t('protection.source')}
              value={upSource}
              testId="protection-upstream-source"
              onCommit={setUpSource}
            />
          </Part>
        )}
      </div>
    </div>
  );
}

function SpdForm({ pd, row }: { pd: PanelDevice; row: SpdProtection }) {
  const { t } = useTranslation();
  const own = pd.protection;
  const [type, setType] = useState<SpdType>(own?.spd?.type ?? 'T2');
  const [maxFuseA, setMaxFuse] = useState(own?.spd?.maxFuseA ?? null);
  const [isccrKa, setIsccr] = useState(own?.spd?.isccrKa ?? null);
  const [fuseA, setFuse] = useState(own?.spd?.fuseA ?? null);
  const [source, setSource] = useState(own?.spd?.source ?? '');
  const [coordinated, setCoordinated] = useState(own?.spdUpstream?.coordinated ?? true);
  const [upSource, setUpSource] = useState(own?.spdUpstream?.source ?? '');
  return (
    <div data-testid="protection-form">
      <h3>{t('protection.documents', { label: row.label })}</h3>
      {pd.locked && <p className="hint">{t('protection.locked')}</p>}
      <div className="cables-settings">
        <Part
          title={t('protection.spdData')}
          testId="protection-spd-data"
          pd={pd}
          changes={{ spd: { type, maxFuseA, isccrKa, fuseA, source: source.trim() || null } }}
          clear={own?.spd ? { spd: null } : null}
        >
          <SelectField
            label={t('protection.spdType')}
            value={type}
            testId="protection-spd-type"
            options={SPD_TYPES.map((v) => [v, v])}
            onChange={(v) => setType(v as SpdType)}
          />
          <OptionalNumberField
            label={t('protection.maxFuse')}
            value={maxFuseA}
            testId="protection-spd-max-fuse"
            onCommit={setMaxFuse}
          />
          <OptionalNumberField
            label={t('protection.isccrKa')}
            value={isccrKa}
            testId="protection-spd-isccr"
            onCommit={setIsccr}
          />
          <OptionalNumberField
            label={t('protection.ownFuse')}
            value={fuseA}
            testId="protection-spd-fuse"
            onCommit={setFuse}
          />
          <TextField
            label={t('protection.source')}
            value={source}
            testId="protection-spd-source"
            onCommit={setSource}
          />
        </Part>
        {row.upstreamId && (
          <Part
            title={t('protection.above', { label: row.upstream })}
            testId="protection-spd-upstream"
            pd={pd}
            changes={{ spdUpstream: { id: row.upstreamId, coordinated, source: upSource } }}
            clear={own?.spdUpstream ? { spdUpstream: null } : null}
          >
            <SelectField
              label={t('protection.coordination')}
              value={coordinated ? 'yes' : 'no'}
              testId="protection-spd-coordinated"
              options={[
                ['yes', t('protection.coordinated')],
                ['no', t('protection.uncoordinated')],
              ]}
              onChange={(v) => setCoordinated(v === 'yes')}
            />
            <TextField
              label={t('protection.source')}
              value={upSource}
              testId="protection-spd-upstream-source"
              onCommit={setUpSource}
            />
          </Part>
        )}
      </div>
    </div>
  );
}

export function SupplyFields() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const supply = (key: 'loopOhm' | 'shortCircuitKa') => {
    const v = protectionSettings(p)[key];
    // rozsahy hlídá schéma příkazu, neplatná hodnota se neuloží
    const save = (next: SupplyValue | null) => {
      const changes = { [key]: next };
      if (protectionSettingsPatch.safeParse(changes).success) dispatch(setProtection(changes));
    };
    return (
      <fieldset>
        <legend>{t(`protection.${key}`)}</legend>
        <OptionalNumberField
          label={t(`protection.${key}Value`)}
          value={v?.value ?? null}
          origin={v?.basis === 'estimate' ? 'estimate' : undefined}
          testId={`protection-${key}`}
          onCommit={(value) =>
            save(value === null ? null : { basis: 'estimate', source: null, ...v, value })
          }
        />
        {v && (
          <>
            <SelectField
              label={t('protection.origin')}
              value={v.basis}
              testId={`protection-${key}-basis`}
              options={VALUE_BASES.map((b) => [b, t(`protection.valueBasis.${b}`)])}
              onChange={(basis) => save({ ...v, basis: basis as ValueBasis })}
            />
            <TextField
              label={t('protection.source')}
              value={v.source ?? ''}
              testId={`protection-${key}-source`}
              onCommit={(s) => save({ ...v, source: s.trim() || null })}
            />
          </>
        )}
      </fieldset>
    );
  };
  return (
    <div className="cables-settings">
      {supply('loopOhm')}
      {supply('shortCircuitKa')}
    </div>
  );
}
