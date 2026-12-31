import {
  EARTH_RULE_JOINTS,
  EARTH_RULE_LEVELS,
  EARTH_RULE_ORIGINS,
  EARTH_RULE_PARAMS,
  EARTH_RULE_PLACES,
  type EarthRule,
  type Id,
  removeEarthRule,
  saveEarthRule,
} from '@ed/core';
import { ruleSource } from '@ed/electrical';
import { earthRuleGaps, earthRuleMatrix } from '@ed/services';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Disclosure } from './FoundationRuns';
import { OptionalNumberField, SelectField, TextField } from './fields';

const SOURCE = [
  'document',
  'edition',
  'changes',
  'article',
  'effective',
  'scope',
  'author',
  'verifiedOn',
] as const;
const LPS = { any: null, yes: true, no: false } as const;

/** Požadavky projektu, výrobce a normy na spoje. Hodnoty zadává uživatel i se zdrojem. */
export function EarthRules() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [name, setName] = useState('');
  const rules = p.earthwork?.rules ?? [];
  return (
    <Disclosure
      reveal={rules.length > 0}
      testId="earth-rules"
      summary={`${t('earthwork.rules.title')}: ${rules.length}`}
    >
      <p className="hint">{t('earthwork.rules.hint')}</p>
      {rules.map((x) => (
        <Rule key={x.id} value={x} />
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          dispatch(saveEarthRule({ name: name.trim(), joints: ['splice'] }));
          setName('');
        }}
      >
        <label>
          {t('earthwork.rules.name')}
          <input
            value={name}
            data-testid="earth-rule-name"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button disabled={!name.trim()} data-testid="earth-rule-add">
          {t('earthwork.rules.add')}
        </button>
      </form>
      {!rules.length && (
        <Action
          small
          data-testid="earth-rule-two"
          onClick={() =>
            dispatch(
              saveEarthRule({
                name: t('earthwork.rules.addTwo'),
                joints: ['splice', 'teeStrip', 'teeWire'],
                value: 2,
              }),
            )
          }
        >
          {t('earthwork.rules.addTwo')}
        </Action>
      )}
      <Matrix />
    </Disclosure>
  );
}

function Rule({ value: x }: { value: EarthRule }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const save = (c: Omit<Parameters<typeof saveEarthRule>[0], 'id'>) =>
    dispatch(saveEarthRule({ id: x.id, ...c }));
  const gaps = earthRuleGaps(x);
  const toggle = <T,>(list: readonly T[], v: T, on: boolean) =>
    on ? [...list, v] : list.filter((k) => k !== v);
  const list = (v: string) => [
    ...new Set(
      v
        .split(';')
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  ];
  return (
    <details data-testid="earth-rule">
      <summary>
        {[
          x.name,
          t(`earthwork.rules.origins.${x.origin}`),
          x.value !== null &&
            `${x.value.toLocaleString('cs-CZ')} ${x.param === 'count' ? 'ks' : 'mm'}`,
          // „doloženo“ smí stát jen u normy s úplným podkladem
          x.origin === 'norm' &&
            t(x.on && !gaps.length ? 'earthwork.rules.ready' : 'earthwork.rules.norm.unverified'),
        ]
          .filter(Boolean)
          .join(' · ')}
      </summary>
      {gaps.length > 0 && (
        <p data-testid="earth-rule-gaps">
          {t('earthwork.rules.idle', {
            name: x.name,
            list: gaps.map((k) => t(`earthwork.rules.gap.${k}`)).join(', '),
          })}
        </p>
      )}
      <p className="hint">
        {ruleSource(x, (k, v) => t(k, v ?? {})) || t('earthwork.rules.noSource')}
      </p>
      <label className="foundation-check">
        <input type="checkbox" checked={x.on} onChange={(e) => save({ on: e.target.checked })} />
        {t('earthwork.rules.on')}
      </label>
      <div className="heat-fields">
        <TextField
          label={t('earthwork.rules.name')}
          value={x.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <SelectField
          label={t('earthwork.rules.origin')}
          value={x.origin}
          testId="earth-rule-origin"
          options={EARTH_RULE_ORIGINS.map((k) => [k, t(`earthwork.rules.origins.${k}`)])}
          onChange={(v) => save({ origin: v as EarthRule['origin'] })}
        />
        <SelectField
          label={t('earthwork.rules.param')}
          value={x.param}
          options={EARTH_RULE_PARAMS.map((k) => [k, t(`earthwork.rules.params.${k}`)])}
          // jiný údaj je jiné číslo
          onChange={(v) => save({ param: v as EarthRule['param'], value: null })}
        />
        <OptionalNumberField
          label={t('earthwork.rules.value', { unit: x.param === 'count' ? 'ks' : 'mm' })}
          min={0}
          integer={x.param === 'count'}
          value={x.value}
          placeholder={t('foundation.unset')}
          testId="earth-rule-value"
          onCommit={(value) => save({ value })}
        />
        <SelectField
          label={t('earthwork.rules.level')}
          value={x.level}
          options={EARTH_RULE_LEVELS.map((k) => [k, t(`earthwork.rules.levels.${k}`)])}
          onChange={(v) => save({ level: v as EarthRule['level'] })}
        />
        <SelectField
          label={t('earthwork.rules.lps')}
          value={x.lps === null ? 'any' : x.lps ? 'yes' : 'no'}
          testId="earth-rule-lps"
          options={(['any', 'yes', 'no'] as const).map((k) => [
            k,
            t(`earthwork.rules.lpsValue.${k}`),
          ])}
          onChange={(v) => save({ lps: LPS[v as keyof typeof LPS] })}
        />
        <TextField
          label={t('earthwork.rules.clamp')}
          value={x.clamp}
          onCommit={(v) => save({ clamp: v.trim() })}
        />
        <TextField
          label={t('earthwork.rules.materials')}
          value={x.materials.join('; ')}
          placeholder={t('earthwork.materialsHint')}
          onCommit={(v) => save({ materials: list(v) })}
        />
        <TextField
          label={t('earthwork.rules.note')}
          value={x.note}
          onCommit={(v) => save({ note: v.trim() })}
        />
      </div>
      <h5>{t('earthwork.rules.joints')}</h5>
      <div className="foundation-faces">
        {EARTH_RULE_JOINTS.map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={x.joints.includes(k)}
              disabled={x.joints.length === 1 && x.joints[0] === k}
              data-testid={`earth-rule-joint-${k}`}
              onChange={(e) => save({ joints: toggle(x.joints, k, e.target.checked) })}
            />
            {t(`earthwork.rules.joint.${k}`)}
          </label>
        ))}
      </div>
      <h5>{t('earthwork.rules.places')}</h5>
      <div className="foundation-faces">
        {EARTH_RULE_PLACES.map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={x.places.includes(k)}
              onChange={(e) => save({ places: toggle(x.places, k, e.target.checked) })}
            />
            {t(`earthwork.rules.place.${k}`)}
          </label>
        ))}
      </div>
      {!!p.earthwork?.details.length && (
        <>
          <h5>{t('earthwork.rules.except')}</h5>
          <div className="foundation-faces">
            {p.earthwork.details.map((v) => (
              <label key={v.id}>
                <input
                  type="checkbox"
                  checked={x.except.includes(v.id)}
                  onChange={(e) => save({ except: toggle<Id>(x.except, v.id, e.target.checked) })}
                />
                {v.name}
              </label>
            ))}
          </div>
        </>
      )}
      <h5>{t('earthwork.rules.source')}</h5>
      <div className="heat-fields">
        {SOURCE.map((k) =>
          k === 'effective' || k === 'verifiedOn' ? (
            <label key={k}>
              {t(`earthwork.rules.field.${k}`)}
              <input
                type="date"
                value={x.source[k]}
                onChange={(e) => save({ source: { [k]: e.target.value } })}
              />
            </label>
          ) : (
            <TextField
              key={k}
              label={t(`earthwork.rules.field.${k}`)}
              value={x.source[k]}
              testId={`earth-rule-${k}`}
              onCommit={(v) => save({ source: { [k]: v.trim() } })}
            />
          ),
        )}
      </div>
      <Action small kind="danger" onClick={() => dispatch(removeEarthRule({ id: x.id }))}>
        {t('earthwork.rules.remove')}
      </Action>
    </details>
  );
}

/** Co je pro který spoj a prostředí doložené. Prázdná norma je vždy „neověřeno“. */
function Matrix() {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  return (
    <Disclosure reveal={false} testId="earth-rule-matrix" summary={t('earthwork.rules.matrix')}>
      <div className="earth-matrix">
        <table className="ui-table">
          <thead>
            <tr>
              <th>{t('earthwork.rules.row')}</th>
              {EARTH_RULE_PLACES.map((k) => (
                <th key={k}>{t(`earthwork.rules.place.${k}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {earthRuleMatrix(p).map((r) => (
              <tr key={r.joint}>
                <th>
                  {t(`earthwork.rules.joint.${r.joint}`)}
                  {r.plain && <small> {t('earthwork.rules.plain')}</small>}
                </th>
                {r.cells.map((c) => (
                  <td key={c.place}>
                    {c.joints > 0 && <b>{t('earthwork.rules.inProject', { n: c.joints })} </b>}
                    {EARTH_RULE_ORIGINS.flatMap((origin) =>
                      c.counts[origin].map((v) => (
                        <span key={v.ruleId}>
                          {t('earthwork.rules.cell', {
                            who: t(`earthwork.rules.origins.${origin}`),
                            v: v.value,
                          })}
                          <br />
                        </span>
                      )),
                    )}
                    {!c.counts.norm.length && <small>{t('earthwork.rules.norm.unverified')}</small>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Disclosure>
  );
}
