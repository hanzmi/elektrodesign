import {
  type Id,
  RADON_DISTANCES,
  RADON_RECORDS,
  type RadonDistance,
  type RadonDistanceKind,
  type RadonRecordKind,
  emptyRadon,
  removeRadonRecord,
  saveRadon,
  sitePhotos,
} from '@ed/core';
import { czDate } from '@ed/electrical';
import { type RadonReport, pipeAssemblies, saveRadonRecord } from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Disclosure } from './FoundationRuns';
import { OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
/** Díly odvětrání do výběru. */
const partOptions = (p: Parameters<typeof pipeAssemblies>[0]) =>
  pipeAssemblies(p)
    .filter((a) => a.run.use === 'radon')
    .flatMap((a) =>
      a.parts.map((x): [string, string] => [x.part.id, `${x.mark} · ${x.product.name}`]),
    );

/** Ventilátor, nebo u přípravy místo, kam se později osadí. */
export function RadonFanForm() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { fan, mode } = p.radon ?? emptyRadon();
  const save = (x: Partial<typeof fan>) => dispatch(saveRadon({ fan: x }));
  const devices = Object.values(p.devices)
    .filter((d) => d.label)
    .map((d): [string, string] => [d.id, d.label]);
  return (
    <Disclosure reveal={false} testId="radon-fan" summary={t('radon.fan')}>
      <div className="heat-fields">
        <SelectField
          label={t('radon.fans.part')}
          value={fan.partId ?? ''}
          testId="radon-fan-part"
          options={[['', t('radon.unset')], ...partOptions(p)]}
          onChange={(v) => save({ partId: (v || null) as Id | null })}
        />
        <SelectField
          label={t('radon.fans.device')}
          value={fan.deviceId ?? ''}
          testId="radon-fan-device"
          options={[['', t('radon.unset')], ...devices]}
          onChange={(v) =>
            save({ deviceId: (v || null) as Id | null, ...(!v && { boughtInElectro: false }) })
          }
        />
        {mode === 'active' && (
          <>
            <OptionalNumberField
              label={t('radon.fans.airflow')}
              above={0}
              value={fan.airflowM3h}
              testId="radon-fan-airflow"
              onCommit={(airflowM3h) => save({ airflowM3h })}
            />
            <OptionalNumberField
              label={t('radon.fans.pressure')}
              above={0}
              value={fan.pressurePa}
              testId="radon-fan-pressure"
              onCommit={(pressurePa) => save({ pressurePa })}
            />
            {(['source', 'service', 'monitoring'] as const).map((k) => (
              <TextField
                key={k}
                label={t(`radon.fans.${k}`)}
                value={fan[k]}
                testId={`radon-fan-${k}`}
                onCommit={(v) => save({ [k]: v.trim() })}
              />
            ))}
          </>
        )}
      </div>
      {fan.deviceId && mode === 'active' && (
        <label className="foundation-check">
          <input
            type="checkbox"
            checked={fan.boughtInElectro}
            data-testid="radon-fan-bought"
            onChange={(e) => save({ boughtInElectro: e.target.checked })}
          />
          {t('radon.fans.bought')}
        </label>
      )}
    </Disclosure>
  );
}

/** Odstupy vyústění: požadavek i se zdrojem zadá uživatel, skutečnost se měří v modelu. */
export function RadonDistances({ report: r }: { report: RadonReport }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const list = p.radon?.distances ?? [];
  const blank = { minMm: null as number | null, source: '', edition: '', scope: '' };
  const [kind, setKind] = useState<RadonDistanceKind>('aboveRoof');
  const [draft, setDraft] = useState(blank);
  const save = (distances: RadonDistance[]) => dispatch(saveRadon({ distances }));
  return (
    <Disclosure reveal={false} testId="radon-distances" summary={t('radon.distances.title')}>
      <p className="hint">{t('radon.distances.hint')}</p>
      <ul>
        {list.map((x) => {
          const found = r.distances.filter((v) => v.kind === x.kind);
          return (
            <li key={x.kind} data-testid="radon-distance">
              {t('radon.distances.min', { what: t(`radon.distance.${x.kind}`) })} {fmt(x.minMm)} ·{' '}
              {[x.source, x.edition, x.scope].filter(Boolean).join(', ')} ·{' '}
              {found
                .map((v) =>
                  v.actualMm === null
                    ? t('radon.distances.unknown')
                    : t('radon.distances.actual', { mm: fmt(v.actualMm, 0) }),
                )
                .join(', ')}{' '}
              <Action small onClick={() => save(list.filter((v) => v !== x))}>
                {t('radon.distances.remove')}
              </Action>
            </li>
          );
        })}
      </ul>
      <div className="heat-fields">
        <SelectField
          label={t('radon.distances.title')}
          value={kind}
          testId="radon-distance-kind"
          options={RADON_DISTANCES.map((k) => [k, t(`radon.distance.${k}`)])}
          onChange={(v) => setKind(v as RadonDistanceKind)}
        />
        <OptionalNumberField
          label={t('radon.distances.min', { what: t(`radon.distance.${kind}`) })}
          above={0}
          value={draft.minMm}
          testId="radon-distance-min"
          onCommit={(minMm) => setDraft((d) => ({ ...d, minMm }))}
        />
        {(['source', 'edition', 'scope'] as const).map((k) => (
          <TextField
            key={k}
            label={t(`radon.distances.${k}`)}
            value={draft[k]}
            testId={`radon-distance-${k}`}
            onCommit={(v) => setDraft((d) => ({ ...d, [k]: v.trim() }))}
          />
        ))}
      </div>
      <Action
        small
        data-testid="radon-distance-add"
        {...((!draft.minMm || !draft.source) && { reason: t('radon.distances.missing') })}
        onClick={() => {
          save([...list.filter((x) => x.kind !== kind), { ...draft, kind, minMm: draft.minMm! }]);
          setDraft(blank);
        }}
      >
        {t('radon.distances.add')}
      </Action>
    </Disclosure>
  );
}

/** Kontroly, protokoly a měření; změna provedení je sama označí k prověření. */
export function RadonRecords({ report: r, partId }: { report: RadonReport; partId: Id | null }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const parts = partOptions(p);
  const blank = {
    kind: 'inspection' as RadonRecordKind,
    part: undefined as Id | null | undefined,
    ...{ date: '', person: '', value: null as number | null, unit: 'Bq/m³', note: '' },
    photos: [] as string[],
  };
  const [draft, setDraft] = useState(blank);
  const set = (x: Partial<typeof blank>) => setDraft((d) => ({ ...d, ...x }));
  // vybraný díl se nabídne sám, dokud uživatel nezvolí jinak
  const offered = parts.some(([id]) => id === partId) ? partId : null;
  const part = draft.part === undefined ? offered : draft.part;
  const photos = sitePhotos(p);
  const missing = !draft.date || (draft.value !== null && !draft.unit);
  return (
    <Disclosure
      reveal={false}
      testId="radon-records"
      summary={t('radon.records.title', { n: r.records.length })}
    >
      <ul>
        {r.records.map(({ record: x, mark, state }) => (
          <li key={x.id} data-testid="radon-record" data-state={state}>
            {[
              t(`radon.record.${x.kind}`),
              mark ?? (!x.partId && t('radon.records.whole')),
              czDate(x.date),
              x.person,
              x.value !== null && `${fmt(x.value)} ${x.unit}`,
              x.note,
              t(`radon.recordState.${state}`),
            ]
              .filter(Boolean)
              .join(' · ')}{' '}
            {state === 'changed' && (
              <Action
                small
                data-testid="radon-record-review"
                onClick={() => dispatch(saveRadonRecord({ id: x.id, reviewed: true }))}
              >
                {t('radon.records.reviewed')}
              </Action>
            )}
            <Action small kind="quiet" onClick={() => dispatch(removeRadonRecord({ id: x.id }))}>
              {t('radon.records.remove')}
            </Action>
          </li>
        ))}
      </ul>
      <div className="heat-fields">
        <SelectField
          label={t('radon.records.kind')}
          value={draft.kind}
          testId="radon-record-kind"
          options={RADON_RECORDS.map((k) => [k, t(`radon.record.${k}`)])}
          onChange={(v) => set({ kind: v as RadonRecordKind })}
        />
        <SelectField
          label={t('radon.records.part')}
          value={part ?? ''}
          testId="radon-record-part"
          options={[['', t('radon.records.whole')], ...parts]}
          onChange={(v) => set({ part: (v || null) as Id | null })}
        />
        <label className="field">
          {t('radon.records.date')}
          <input
            type="date"
            value={draft.date}
            data-testid="radon-record-date"
            onChange={(e) => set({ date: e.target.value })}
          />
        </label>
        <TextField
          label={t('radon.records.person')}
          value={draft.person}
          testId="radon-record-person"
          onCommit={(person) => set({ person: person.trim() })}
        />
        {draft.kind === 'measurement' && (
          <>
            <OptionalNumberField
              label={t('radon.records.value')}
              value={draft.value}
              testId="radon-record-value"
              onCommit={(value) => set({ value })}
            />
            <TextField
              label={t('radon.records.unit')}
              value={draft.unit}
              testId="radon-record-unit"
              onCommit={(unit) => set({ unit: unit.trim() })}
            />
          </>
        )}
        <TextField
          label={t('radon.records.note')}
          value={draft.note}
          testId="radon-record-note"
          onCommit={(note) => set({ note: note.trim() })}
        />
      </div>
      {photos.length > 0 && (
        <fieldset>
          <legend>{t('radon.records.photos')}</legend>
          {photos.map((x, i) => (
            <label key={x.key} className="foundation-check">
              <input
                type="checkbox"
                checked={draft.photos.includes(x.key)}
                onChange={(e) =>
                  set({
                    photos: e.target.checked
                      ? [...draft.photos, x.key]
                      : draft.photos.filter((k) => k !== x.key),
                  })
                }
              />
              {czDate(x.entry.date)} · {i + 1}
            </label>
          ))}
        </fieldset>
      )}
      <Action
        small
        kind="primary"
        data-testid="radon-record-add"
        {...(missing && { reason: t('radon.records.missing') })}
        onClick={() => {
          const { kind, date, person, note, value, unit } = draft;
          const measured = kind === 'measurement' && value !== null;
          dispatch(
            saveRadonRecord({
              ...{ kind, date, person, note, partId: part, photos: draft.photos },
              ...(measured && { value, unit }),
            }),
          );
          setDraft(blank);
        }}
      >
        {t('radon.records.add')}
      </Action>
    </Disclosure>
  );
}
