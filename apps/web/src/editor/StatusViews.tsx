import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  costStatuses,
  removeCostStatus,
  saveCostStatus,
  setProcurement,
  PROCUREMENT_STEPS,
  type CostStatus,
} from '@ed/core';
import { statusChanges, type ActualRow } from '@ed/electrical';
import { statusName } from '../bomView';
import { ids, useProjectStore } from '../store';
import { Action } from '../ui/controls';

/** Bílý, nebo tmavý text podle světlosti štítku. */
function ink(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#19354a' : '#ffffff';
}
const paint = (s: CostStatus | undefined) =>
  s && { background: s.color, borderColor: s.color, color: ink(s.color) };

const label = (row: ActualRow, statuses: CostStatus[], t: TFunction) => {
  const status = statuses.find((s) => s.id === row.statusId);
  return { status, text: row.mixedStatus ? t('status.mixed') : status && statusName(status, t) };
};

/** Štítek jen ke čtení, například v souhrnu. */
export function StatusBadge({ row }: { row: ActualRow }) {
  const { t } = useTranslation();
  const statuses = costStatuses(useProjectStore((s) => s.project));
  const { status, text } = label(row, statuses, t);
  return text ? (
    <span className="cost-status" style={paint(status)}>
      {text}
    </span>
  ) : null;
}

/** Změna stavu položky ve zvoleném rozsahu. U celé stavby platí pro všechny její místnosti. */
export function StatusSelect({ row, name }: { row: ActualRow; name: string }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const batch = useProjectStore((s) => s.batch);
  const statuses = costStatuses(project);
  const { status } = label(row, statuses, t);
  return (
    <select
      className="cost-status"
      aria-label={t('status.title') + ' · ' + name}
      style={paint(status)}
      value={row.mixedStatus ? 'mixed' : (row.statusId ?? '')}
      onChange={(e) =>
        batch(
          statusChanges(project, row, e.target.value || null).map(setProcurement),
          t('status.title'),
        )
      }
    >
      <option value="">{t('status.none')}</option>
      {row.mixedStatus && (
        <option value="mixed" disabled>
          {t('status.mixed')}
        </option>
      )}
      {statuses.map((s) => (
        <option key={s.id} value={s.id}>
          {statusName(s, t)}
        </option>
      ))}
    </select>
  );
}

/** Úprava samotných štítků projektu. */
export function StatusEditor() {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const used = new Set(
    Object.values(project.procurement ?? {}).flatMap((rooms) =>
      Object.values(rooms).map((v) => v.statusId),
    ),
  );
  return (
    <details data-testid="status-editor">
      <summary>{t('status.edit')}</summary>
      <p>{t('status.note')}</p>
      {costStatuses(project).map((s) => {
        const name = statusName(s, t);
        return (
          <div key={s.id} className="status-row">
            <input
              key={s.color}
              type="color"
              aria-label={t('status.color') + ' · ' + name}
              defaultValue={s.color}
              onBlur={(e) => {
                if (e.target.value !== s.color)
                  dispatch(saveCostStatus({ ...s, color: e.target.value }));
              }}
            />
            <StatusName key={name} status={s} name={name} />
            <select
              aria-label={t('status.step') + ' · ' + name}
              value={s.step ?? ''}
              onChange={(e) => {
                const step = PROCUREMENT_STEPS.find((v) => v === e.target.value);
                dispatch(saveCostStatus({ ...s, step }));
              }}
            >
              <option value="">{t('status.noStep')}</option>
              {PROCUREMENT_STEPS.map((v) => (
                <option key={v} value={v}>
                  {t('status.fills', { name: t('procurement.' + v) })}
                </option>
              ))}
            </select>
            <Action
              kind="danger"
              onClick={() => {
                if (!used.has(s.id) || window.confirm(t('status.confirm', { name })))
                  dispatch(removeCostStatus({ id: s.id }));
              }}
            >
              {t('invoice.delete')}
            </Action>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() =>
          dispatch(saveCostStatus({ id: ids.next(), name: t('status.newName'), color: '#5b6b78' }))
        }
      >
        {t('status.add')}
      </button>
    </details>
  );
}

function StatusName({ status, name }: { status: CostStatus; name: string }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [text, setText] = useState(name);
  return (
    <input
      aria-label={t('status.name') + ' · ' + name}
      maxLength={40}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      onBlur={() => {
        const next = text.trim();
        if (!next) setText(name);
        else if (next !== name) dispatch(saveCostStatus({ ...status, name: next }));
      }}
    />
  );
}
