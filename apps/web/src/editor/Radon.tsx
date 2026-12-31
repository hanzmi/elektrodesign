import {
  type Id,
  RADON_MODES,
  type RadonMode,
  addRadonDivider,
  emptyRadon,
  removeRadonDivider,
  removeRadonField,
  saveRadon,
  saveRadonField,
  saveRadonLink,
} from '@ed/core';
import { radonValues } from '@ed/electrical';
import {
  type RadonFieldState,
  type RadonIssue,
  type RadonReport,
  type V3,
  foundationTakeoff,
  radonBranch,
  radonReport,
} from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Disclosure } from './FoundationRuns';
import { PassageForm } from './PipeFindings';
import { RadonDistances, RadonFanForm, RadonRecords } from './RadonRecords';
import { SelectField, TextField } from './fields';
import type { PipePick } from './pipeView';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
export type RadonJump = (x: { runId: Id | null; partId: Id | null; at: V3 | null }) => void;

/** Odvětrání podloží nad sestavami potrubí: tři oddělené informace, pole, nálezy a doklady. */
export function Radon({
  partId,
  jump,
  pick,
}: {
  /** Díl vybraný v nákresu. */
  partId: Id | null;
  jump: RadonJump;
  pick: PipePick;
}) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const r = radonReport(p);
  const open = r.passages.filter((x) => x.gaps.length).length;
  const key = !r.total ? 'fieldsNone' : r.connected === r.total ? 'fieldsAll' : 'fields';
  const branch = partId && r.outlets.length + r.collectors.length ? radonBranch(p, partId) : null;
  const markOf = (id: Id) =>
    p.pipework?.runs.length ? (r.collectors.find((c) => c.partId === id)?.mark ?? null) : null;
  return (
    <div className="foundation" data-testid="radon">
      <ul className="radon-summary" aria-live="polite">
        <li data-testid="radon-connected" data-ok={!!r.total && r.connected === r.total}>
          {t(`radon.summary.${key}`, { n: r.connected, of: r.total })}
        </li>
        <li data-testid="radon-passages" data-ok={!open}>
          {r.passages.length
            ? t('radon.summary.passages', { n: open, of: r.passages.length })
            : t('radon.summary.passagesNone')}
        </li>
        <li data-testid="radon-effect" data-ok={r.proof.effect === 'measured'}>
          {t('radon.summary.effect')}: {t(`radon.effects.${r.proof.effect}`)}
        </li>
      </ul>
      <p className="hint">{t('radon.warning')}</p>
      {branch && branch.fields.length > 0 && (
        <p data-testid="radon-branch">
          {r.fields
            .filter((x) => branch.fields.includes(x.field.id))
            .map((x) => `${x.field.name} ${x.collectors.map(markOf).filter(Boolean).join(', ')}`)
            .join(' · ')}
          {' · '}
          {t(branch.out ? 'radon.state.connected' : 'radon.state.blocked')}
        </p>
      )}
      {r.levels.length > 0 && (
        <p>
          {t('radon.levels', {
            list: r.levels.map((x) => `${x.name} (${x.mark})`).join(', '),
          })}
        </p>
      )}
      <p data-testid="radon-lengths">
        {t('radon.lengths')}:{' '}
        {t('radon.lengthsText', {
          drain: fmt(r.lengths.drainMm / 1000),
          solid: fmt(r.lengths.solidMm / 1000),
        })}
      </p>
      <Issues list={r.issues} jump={jump} />
      <Settings report={r} />
      <Fields report={r} jump={jump} pick={pick} />
      <Passages report={r} jump={jump} />
      {p.radon?.mode && p.radon.mode !== 'passive' && <RadonFanForm />}
      <RadonDistances report={r} />
      <RadonRecords report={r} partId={partId} />
    </div>
  );
}

function Issues({ list, jump }: { list: RadonIssue[]; jump: RadonJump }) {
  const { t } = useTranslation();
  return (
    <div data-testid="radon-issues">
      <h5>{list.length ? t('radon.findings', { n: list.length }) : t('radon.noFindings')}</h5>
      <ul className="foundation-runs">
        {list.map((x, i) => (
          <li key={i}>
            <button type="button" data-testid={`radon-issue-${x.code}`} onClick={() => jump(x)}>
              <b>
                {t(
                  `radon.issue.${x.code}`,
                  radonValues(x, (k, v) => t(k, v ?? {})),
                )}
              </b>
              <small>{t(`radon.next.${x.code}`)}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Settings({ report }: { report: RadonReport }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const r = p.radon ?? emptyRadon();
  const layers = [...new Set(foundationTakeoff(p).layers.map((x) => x.name))];
  const survey = [
    ['date', 'surveyDate'],
    ['author', 'surveyAuthor'],
    ['source', 'surveySource'],
  ] as const;
  return (
    <Disclosure
      reveal={!r.mode || !report.layer}
      testId="radon-settings"
      summary={t('radon.settings')}
    >
      <div className="heat-fields">
        <SelectField
          label={t('radon.mode')}
          value={r.mode ?? ''}
          testId="radon-mode"
          options={[
            ['', t('radon.unset')],
            ...RADON_MODES.map((k): [string, string] => [k, t(`radon.modes.${k}`)]),
          ]}
          onChange={(v) => dispatch(saveRadon({ mode: (v || null) as RadonMode | null }))}
        />
        <SelectField
          label={t('radon.layer')}
          value={r.layer ?? ''}
          testId="radon-layer"
          options={[
            ['', t('radon.unset')],
            ...[...new Set([...layers, ...(r.layer ? [r.layer] : [])])].map(
              (k): [string, string] => [k, k],
            ),
          ]}
          onChange={(v) => dispatch(saveRadon({ layer: v || null }))}
        />
        {survey.map(([k, label]) =>
          k === 'date' ? (
            <label key={k} className="field">
              {t(`radon.${label}`)}
              <input
                type="date"
                value={r.survey.date}
                data-testid="radon-survey-date"
                onChange={(e) => dispatch(saveRadon({ survey: { date: e.target.value } }))}
              />
            </label>
          ) : (
            <TextField
              key={k}
              label={t(`radon.${label}`)}
              value={r.survey[k]}
              testId={`radon-survey-${k}`}
              onCommit={(v) => dispatch(saveRadon({ survey: { [k]: v.trim() } }))}
            />
          ),
        )}
        {(['design', 'condensate'] as const).map((k) => (
          <TextField
            key={k}
            label={t(`radon.${k}`)}
            value={r[k]}
            testId={`radon-${k}`}
            onCommit={(v) => dispatch(saveRadon({ [k]: v.trim() }))}
          />
        ))}
      </div>
      {!layers.length && <p>{t('radon.fields.noLayer')}</p>}
    </Disclosure>
  );
}

function Fields({
  report: r,
  jump,
  pick,
}: {
  report: RadonReport;
  jump: RadonJump;
  pick: PipePick;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const free = r.regions.filter((x) => !x.fieldId);
  const dividers = p.radon?.dividers ?? [];
  if (!r.layer && !r.fields.length) return null;
  const z = r.layer ? (r.layer.z0 + r.layer.z1) / 2 : 0;
  // předěl se zadá dvěma klepnutími do nákresu
  const split = () =>
    pick.start('radon-a', (a) => pick.start('radon-b', (b) => dispatch(addRadonDivider({ a, b }))));
  return (
    <Disclosure
      reveal
      testId="radon-fields"
      summary={t('radon.fields.title', { n: r.fields.length })}
    >
      <ul className="foundation-runs">
        {free.map((x) => (
          <li key={`r${x.index}`}>
            <button
              type="button"
              onClick={() => jump({ runId: null, partId: null, at: [x.at.x, x.at.y, z] })}
            >
              <b>{t('radon.fields.unconfirmed', { area: fmt(x.areaM2) })}</b>
            </button>
            <Action
              small
              kind="primary"
              data-testid="radon-confirm"
              onClick={() => dispatch(saveRadonField({ at: x.at }))}
            >
              {t('radon.fields.confirm')}
            </Action>
          </li>
        ))}
        {r.fields.map((x) => (
          <FieldRow key={x.field.id} x={x} report={r} jump={jump} z={z} />
        ))}
        {dividers.map((x, i) => (
          <li key={x.id}>
            {t('radon.fields.divider', { n: i + 1 })}{' '}
            <Action small onClick={() => dispatch(removeRadonDivider({ id: x.id }))}>
              {t('radon.fields.removeDivider')}
            </Action>
          </li>
        ))}
      </ul>
      <div className="foundation-picks">
        <Action
          small
          aria-pressed={!!pick.active?.startsWith('radon-')}
          data-testid="radon-split"
          onClick={() => (pick.active?.startsWith('radon-') ? pick.stop() : split())}
        >
          {t(
            pick.active === 'radon-a'
              ? 'radon.fields.splitPick'
              : pick.active === 'radon-b'
                ? 'radon.fields.splitPick2'
                : 'radon.fields.split',
          )}
        </Action>
      </div>
    </Disclosure>
  );
}

function FieldRow({
  x,
  report: r,
  jump,
  z,
}: {
  x: RadonFieldState;
  report: RadonReport;
  jump: RadonJump;
  z: number;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [other, setOther] = useState('');
  const [reason, setReason] = useState('');
  const { field } = x;
  const links = (p.radon?.links ?? []).filter((l) => l.a === field.id || l.b === field.id);
  const name = (id: Id) => r.fields.find((f) => f.field.id === id)?.field.name ?? '';
  return (
    <li data-testid="radon-field" data-state={x.state}>
      <button
        type="button"
        onClick={() => jump({ runId: null, partId: null, at: [field.at.x, field.at.y, z] })}
      >
        <b>{field.name}</b>
        <small>
          {t('radon.fields.facts', {
            area: x.areaM2 === null ? '–' : fmt(x.areaM2),
            state: t(`radon.state.${x.state}`),
          })}
        </small>
      </button>
      <Disclosure reveal={false} testId="radon-field-edit" summary={t('radon.fields.edit')}>
        <div className="heat-fields">
          <TextField
            label={t('radon.fields.name')}
            value={field.name}
            testId="radon-field-name"
            onCommit={(v) => v.trim() && dispatch(saveRadonField({ id: field.id, name: v.trim() }))}
          />
          <TextField
            label={t('radon.fields.exempt')}
            value={field.exempt}
            testId="radon-field-exempt"
            onCommit={(v) => dispatch(saveRadonField({ id: field.id, exempt: v.trim() }))}
          />
        </div>
        {links.map((l) => {
          const to = l.a === field.id ? l.b : l.a;
          return (
            <p key={l.id}>
              {t('radon.fields.linked', { name: name(to), reason: l.reason })}{' '}
              <Action
                small
                onClick={() => dispatch(saveRadonLink({ a: field.id, b: to, reason: null }))}
              >
                {t('radon.fields.unlink')}
              </Action>
            </p>
          );
        })}
        {r.fields.length > 1 && (
          <>
            <div className="heat-fields">
              <SelectField
                label={t('radon.fields.link')}
                value={other}
                testId="radon-link-field"
                options={[
                  ['', t('radon.fields.linkPick')],
                  ...r.fields
                    .filter((f) => f !== x)
                    .map((f): [string, string] => [f.field.id, f.field.name]),
                ]}
                onChange={setOther}
              />
              <TextField
                label={t('radon.fields.linkReason')}
                value={reason}
                testId="radon-link-reason"
                onCommit={setReason}
              />
            </div>
            <Action
              small
              data-testid="radon-link-save"
              {...((!other || !reason.trim()) && { reason: t('radon.fields.linkMissing') })}
              onClick={() => {
                dispatch(saveRadonLink({ a: field.id, b: other as Id, reason: reason.trim() }));
                setReason('');
              }}
            >
              {t('radon.fields.linkSave')}
            </Action>
          </>
        )}
        <Action small kind="danger" onClick={() => dispatch(removeRadonField({ id: field.id }))}>
          {t('radon.fields.remove')}
        </Action>
      </Disclosure>
    </li>
  );
}

function Passages({ report: r, jump }: { report: RadonReport; jump: RadonJump }) {
  const { t } = useTranslation();
  if (!r.passages.length) return null;
  return (
    <Disclosure
      reveal={false}
      testId="radon-passage-list"
      summary={t('radon.passages.title', { n: r.passages.length })}
    >
      <ul className="foundation-runs">
        {r.passages.map((x) => (
          <li key={`${x.clash.partId}/${x.clash.stripId}`} data-testid="radon-passage">
            <button
              type="button"
              onClick={() => jump({ runId: x.clash.runId, partId: x.clash.partId, at: x.clash.at })}
            >
              <b>
                {x.marks.join(' + ')} ·{' '}
                {t(`pipework.clash.${x.clash.kind}`, { name: x.clash.other })}
              </b>
              <small>
                {x.gaps.length
                  ? t('radon.passages.missing', {
                      gaps: x.gaps.map((k) => t(`radon.gap.${k}`)).join(', '),
                    })
                  : t('radon.passages.ok')}
              </small>
            </button>
            <PassageForm key={x.clash.passage?.id} x={x.clash} detailed />
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
