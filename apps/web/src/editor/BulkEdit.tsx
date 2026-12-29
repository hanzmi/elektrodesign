import { type Id, INSTALL_MODES, SOCKET_LOAD_TYPES } from '@ed/core';
import { type BulkField, type BulkValues, bulkSource, bulkSummary, planBulk } from '@ed/electrical';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pasteFields, useBulkStore } from '../bulkEdit';
import { useCatalog } from '../catalog';
import { bulkReason, bulkValueText, deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { Action, Notice } from '../ui/controls';
import { DraftNumber } from '../ui/number-field';
import { useCircuitLabels } from './circuit-labels';
import { SelectField } from './fields';

const MIXED = 'mixed';
/** Kolik řádků náhledu se ukáže bez rozbalení. */
const SHORT = 5;

/** Typy a rozsah výběru; pozice z rámečků zvlášť. */
export function SelectionScope({ ids }: { ids: Id[] }) {
  const { t } = useTranslation();
  const { project, select } = useProjectStore();
  const { byCode } = useCatalog();
  const { kinds, floors, frames } = bulkSummary(project, (c) => byCode.get(c) ?? null, ids);
  const skipped = useBulkStore((s) => s.skipped);
  const partial = frames.filter((f) => f.selected < f.members.length);
  return (
    <div className="bulk-scope" data-testid="bulk-scope">
      <ul>
        {kinds.map(({ code, count }) => (
          <li key={code}>
            {count}× {byCode.get(code)?.name ?? code}
          </li>
        ))}
      </ul>
      {floors.length > 1 && <p>{t('bulkEdit.floors', { count: floors.length })}</p>}
      {frames.length > 0 && (
        <p>
          {t('bulkEdit.frames', {
            count: frames.length,
            positions: frames.reduce((n, f) => n + f.selected, 0),
          })}{' '}
          {partial.length > 0 && t('bulkEdit.partial', { count: partial.length })}
        </p>
      )}
      {skipped.length > 0 && (
        <Action
          small
          data-testid="bulk-add-skipped"
          onClick={() => useProjectStore.setState({ multi: [...new Set([...ids, ...skipped])] })}
        >
          {t('bulkEdit.addSkipped', { count: skipped.length })}
        </Action>
      )}
      {frames.length === 1 && partial.length === 0 && ids.length === frames[0]!.members.length && (
        <Action small onClick={() => select({ kind: 'assembly', id: frames[0]!.id })}>
          {t('device.selectAssembly')}
        </Action>
      )}
    </div>
  );
}

/** Společné vlastnosti výběru: zadání, náhled a jediné potvrzení (#153). */
export function BulkEdit({ ids }: { ids: Id[] }) {
  const { t } = useTranslation();
  const { project, batch } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const { source, draft, setDraft } = useBulkStore();
  const [all, setAll] = useState(false);
  const itemOf = (code: string) => byCode.get(code) ?? null;
  const summary = bulkSummary(project, itemOf, ids);
  const plan = planBulk(project, itemOf, ids, draft);
  const caption = (id: Id) => deviceCaption(project, id, byCode, labels);
  const text = (field: BulkField, v: unknown) => bulkValueText(t, itemOf, field, v);
  const set = (field: BulkField, value: unknown) => {
    const rest = Object.entries(draft).filter(([key]) => key !== field);
    if (value !== undefined) rest.push([field, value as never]);
    setDraft(Object.fromEntries(rest) as BulkValues);
  };
  /** Zadání; hodnota, kterou už mají všechny prvky, není změna. */
  const change = (field: BulkField, values: unknown[], value: unknown) =>
    set(field, values.length === 1 && values[0] === value ? undefined : value);
  const active = Object.keys(draft).length > 0;
  const refused = plan.rows.filter((r) => r.refusal);
  const framePart = refused.filter((r) => r.refusal!.reason === 'framePart').map((r) => r.id);
  const reasons = new Map<string, string[]>();
  for (const r of refused) {
    const why = bulkReason(t, r.refusal!);
    reasons.set(why, [...(reasons.get(why) ?? []), caption(r.id)]);
  }
  const rows = plan.rows.filter((r) => r.changes.length && !r.refusal);
  const given = source && project.devices[source] ? bulkSource(project, itemOf, source) : null;

  const omit = () => {
    const drop = new Set(plan.refused);
    useProjectStore.setState({ multi: ids.filter((id) => !drop.has(id)) });
  };
  const complete = () => {
    const members = framePart.flatMap((id) => {
      const pl = project.devices[id]!.placement;
      return pl.kind === 'assembly' ? project.assemblies[pl.assemblyId]!.members : [];
    });
    useProjectStore.setState({ multi: [...new Set([...ids, ...members])] });
  };
  const apply = () => {
    // projekt se od náhledu změnil: překreslí se nový náhled a potvrdí se ten
    if (useProjectStore.getState().project !== project) return;
    batch(plan.commands, t('bulkEdit.undo'));
    if (useProjectStore.getState().project !== project) setDraft({});
  };

  const options: Partial<Record<BulkField, [string, string][]>> = {
    cableEntry: (['', 'ceilingConduit', 'floorConduit'] as const).map((v) => [
      v,
      text('cableEntry', v || null),
    ]),
    installMode: [
      ['', t('installMode.inherit', { mode: t(`installMode.${project.installMode}`) })],
      ...INSTALL_MODES.map((m): [string, string] => [m, text('installMode', m)]),
    ],
    socketLoad: ['', ...SOCKET_LOAD_TYPES].map((v) => [v, text('socketLoad', v || null)]),
  };
  return (
    <fieldset className="socket-row bulk-edit" data-testid="bulk-edit">
      <legend>{t('bulkEdit.title')}</legend>
      {summary.fields.map(({ field, count, values }) => {
        const mixed = values.length > 1;
        const own = draft[field];
        const part = count < ids.length && (
          <small>{t('bulkEdit.part', { count, total: ids.length })}</small>
        );
        if (field === 'heightMm')
          return (
            <div key={field}>
              <DraftNumber
                label={t('bulk.heightLabel')}
                testId="bulk-height"
                above={0}
                value={own === undefined ? (mixed ? '' : String(values[0] ?? '')) : String(own)}
                onChange={(v) => change(field, values, v === '' ? undefined : Number(v))}
              />
              {mixed && own === undefined && (
                <small data-testid="bulk-mixed">
                  {t('bulkEdit.mixed')}: {values.map((v) => text(field, v)).join(', ')}
                </small>
              )}
              {part}
            </div>
          );
        const list = options[field];
        if (!list) return null;
        const value = own === undefined ? (mixed ? MIXED : (values[0] ?? '')) : (own ?? '');
        return (
          <div key={field}>
            <SelectField
              label={t(`bulkEdit.field.${field}`)}
              testId={field === 'socketLoad' ? 'socket-load' : `bulk-${field}`}
              value={String(value)}
              options={[
                ...(mixed ? [[MIXED, t('bulkEdit.mixed')] as [string, string]] : []),
                ...list,
              ]}
              onChange={(v) => change(field, values, v === MIXED ? undefined : v || null)}
            />
            {part}
          </div>
        );
      })}
      {given && !ids.every((id) => id === source) && (
        <fieldset data-testid="bulk-source">
          <legend>{t('bulkEdit.from', { name: caption(source!) })}</legend>
          {(Object.keys(given) as BulkField[]).map((field) => (
            <label className="check" key={field}>
              <input
                type="checkbox"
                checked={
                  draft[field] !== undefined &&
                  JSON.stringify(draft[field]) === JSON.stringify(given[field])
                }
                onChange={(e) => set(field, e.target.checked ? given[field] : undefined)}
              />
              {t(`bulkEdit.field.${field}`)}: {text(field, given[field])}
            </label>
          ))}
          <small>{t('bulkEdit.never')}</small>
          <Action small onClick={() => setDraft(pasteFields(project, itemOf, source!, ids))}>
            {t('bulkEdit.pasteAll')}
          </Action>
        </fieldset>
      )}
      {active && (
        <div className="bulk-preview" data-testid="bulk-preview">
          <strong role="status">{t('bulkEdit.changes', { count: plan.changed.length })}</strong>{' '}
          {t('bulkEdit.rest', {
            same: plan.rows.length - plan.changed.length - refused.length,
            refused: refused.length,
          })}
          {refused.length > 0 && (
            <Notice kind="warning">
              <p>{t('bulkEdit.blocked')}</p>
              <ul data-testid="bulk-refused">
                {[...reasons].map(([reason, list]) => (
                  <li key={reason}>
                    {reason} {list.join(', ')}
                  </li>
                ))}
              </ul>
              {framePart.length > 0 && (
                <Action small onClick={complete}>
                  {t('bulkEdit.complete')}
                </Action>
              )}{' '}
              <Action small onClick={omit} data-testid="bulk-omit">
                {t('bulkEdit.omit', { count: refused.length })}
              </Action>
            </Notice>
          )}
          <ul>
            {(all ? rows : rows.slice(0, SHORT)).map((r) => (
              <li key={r.id}>
                {caption(r.id)}:{' '}
                {r.changes
                  .map(
                    (c) =>
                      `${t(`bulkEdit.field.${c.field}`)} ${text(c.field, c.from)} → ${text(c.field, c.to)}`,
                  )
                  .join('; ')}
              </li>
            ))}
          </ul>
          {rows.length > SHORT && (
            <Action small kind="quiet" onClick={() => setAll(!all)}>
              {all ? t('bulkEdit.less') : t('bulkEdit.more', { count: rows.length - SHORT })}
            </Action>
          )}
          <div className="bulk-actions">
            <Action
              kind="primary"
              data-testid="bulk-apply"
              reason={
                refused.length
                  ? t('bulkEdit.blocked')
                  : plan.commands.length
                    ? undefined
                    : t('bulk.unchanged')
              }
              onClick={apply}
            >
              {t('bulkEdit.apply', { count: plan.changed.length })}
            </Action>
            <Action data-testid="bulk-cancel" onClick={() => setDraft({})}>
              {t('bulkEdit.cancel')}
            </Action>
          </div>
        </div>
      )}
    </fieldset>
  );
}
