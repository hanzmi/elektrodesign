import {
  FINISH_SLOTS,
  type FinishSlot,
  type Id,
  type RoomFinish,
  setGroupWaste,
  setRoomFinish,
  updateCostItem,
} from '@ed/core';
import { FINISH_KIND_OF, lineCost } from '@ed/electrical';
import { finishQuantities } from '@ed/geometry';
import { writeXlsx } from '@ed/io';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomRow, roomLabels } from '../bomView';
import { XLSX_MIME, downloadBytes } from '../file';
import { finishMaterials, finishSheets, finishSummary, packsOf } from '../finishText';
import { runFunction } from '../functions';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Window, WindowHead } from '../ui/window';
import { Decimal } from './CostViews';
import { OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';
import './finishes.css';

const fmt = (n: number) =>
  n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SIZES = ['tileHeightMm', 'tileLengthMm', 'revealMm'] as const;
const GROUPS: [string, (FinishSlot | (typeof SIZES)[number])[]][] = [
  ['floor', ['floor', 'skirting']],
  ['walls', ['wallBase', 'wallPaint', 'tile', 'tileHeightMm', 'tileLengthMm', 'revealMm']],
  ['ceiling', ['ceilingBase', 'ceilingPaint']],
];
const isSize = (k: string): k is (typeof SIZES)[number] => (SIZES as readonly string[]).includes(k);

/** Povrchy místností a výkaz dokončovacích prací: plochy, prořez a balení. */
export function FinishDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const selection = useProjectStore((s) => s.selection);
  const [checked, setChecked] = useState<ReadonlySet<Id>>(
    () => new Set(selection?.kind === 'room' ? [selection.id] : []),
  );
  const { rooms, issues } = finishQuantities(p);
  const names = useMemo(() => roomLabels(p, t), [p, t]);
  const materials = useMemo(() => finishMaterials(p), [p]);
  const surfaces = new Map(rooms.map((r) => [r.roomId, r]));
  const floors = p.floorOrder.flatMap((floorId) => {
    const ids = [...names.keys()].filter((id) => p.rooms[id]!.floorId === floorId);
    return ids.length ? [{ floorId, ids }] : [];
  });
  // místnost mohla mezitím zmizet přes Zpět nebo MCP
  const chosen = [...checked].filter((id) => p.rooms[id]);
  const toggle = (ids: Id[], on: boolean) =>
    setChecked((old) => {
      const next = new Set(old);
      for (const id of ids)
        if (on) next.add(id);
        else next.delete(id);
      return next;
    });
  const save = (finish: Parameters<typeof setRoomFinish>[0]['finish']) =>
    dispatch(setRoomFinish({ ids: chosen, finish }));
  /** Společná hodnota vybraných místností; undefined = liší se. */
  function common<K extends keyof RoomFinish>(k: K): RoomFinish[K] | null | undefined {
    const values = new Set(chosen.map((id) => p.rooms[id]!.finish?.[k] ?? null));
    return values.size === 1 ? [...values][0] : undefined;
  }
  /** Názvy téhož druhu použité ve stavbě, pak obvyklé. */
  const suggestions = (slot: FinishSlot) => [
    ...new Set([
      ...Object.values(p.rooms).flatMap((r) =>
        FINISH_SLOTS.flatMap((s) =>
          FINISH_KIND_OF[s] === FINISH_KIND_OF[slot] ? (r.finish?.[s] ?? []) : [],
        ),
      ),
      ...t(`finish.suggest.${FINISH_KIND_OF[slot]}`).split('; '),
    ]),
  ];
  const sources = [...names].filter(
    ([id]) => p.rooms[id]!.finish && !(chosen.length === 1 && chosen[0] === id),
  );
  const copyFrom = (id: string) => {
    const from = p.rooms[id as Id]?.finish;
    if (!from) return;
    save(Object.fromEntries([...FINISH_SLOTS, ...SIZES].map((k) => [k, from[k] ?? null])));
  };
  const empty = !materials.length;

  return (
    <Window className="services finishes" label={t('finish.title')} kind="live" onClose={onClose}>
      <WindowHead>
        <Action
          small
          reason={empty ? t('finish.nothing') : undefined}
          onClick={() => downloadBytes(writeXlsx(finishSheets(p, t)), 'povrchy.xlsx', XLSX_MIME)}
        >
          {t('budget.excel')}
        </Action>
      </WindowHead>
      <h4>{t('finish.rooms')}</h4>
      {!names.size && <p>{t('finish.noRooms')}</p>}
      {names.size > 0 && (
        <div className="finish-scroll">
          <table className="ui-table" data-testid="finish-rooms">
            <thead>
              <tr>
                <th>{t('finish.room')}</th>
                <th>{t('finish.floorM2')}</th>
                <th>{t('finish.wallM2')}</th>
                <th>{t('finish.skirtingM')}</th>
                <th>{t('finish.surfaces')}</th>
              </tr>
            </thead>
            {floors.map(({ floorId, ids }) => {
              const on = ids.filter((id) => checked.has(id)).length;
              return (
                <tbody key={floorId}>
                  <tr className="finish-floor">
                    <th colSpan={5} scope="rowgroup">
                      <label>
                        <input
                          type="checkbox"
                          checked={on === ids.length}
                          ref={(el) => {
                            if (el) el.indeterminate = on > 0 && on < ids.length;
                          }}
                          onChange={(e) => toggle(ids, e.target.checked)}
                        />
                        {t('finish.wholeFloor', { name: p.floors[floorId]!.name })}
                      </label>
                    </th>
                  </tr>
                  {ids.map((id) => {
                    const s = surfaces.get(id);
                    return (
                      <tr key={id}>
                        <td>
                          <label>
                            <input
                              type="checkbox"
                              checked={checked.has(id)}
                              onChange={(e) => toggle([id], e.target.checked)}
                            />
                            {names.get(id)!.split(' · ').slice(1).join(' · ')}
                          </label>
                        </td>
                        <td>{s ? fmt(s.floorM2) : '—'}</td>
                        <td>{s ? fmt(s.wallM2) : '—'}</td>
                        <td>{s ? fmt(s.skirtingM) : '—'}</td>
                        <td>{finishSummary(p, id, t) || t('finish.unset')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      <h4>{t('finish.edit', { n: chosen.length })}</h4>
      {!chosen.length ? (
        <p className="hint">{t('finish.pick')}</p>
      ) : (
        <div data-testid="finish-form">
          {GROUPS.map(([group, fields]) => (
            <fieldset key={group}>
              <legend>{t(`finish.part.${group}`)}</legend>
              <div className="heat-fields">
                {fields.map((k) => {
                  const value = common(k);
                  const placeholder = value === undefined ? t('finish.mixed') : undefined;
                  return isSize(k) ? (
                    <OptionalNumberField
                      key={k}
                      label={t(`finish.field.${k}`)}
                      min={1}
                      value={(value as number | null | undefined) ?? null}
                      placeholder={placeholder ?? t(`finish.empty.${k}`)}
                      testId={`finish-${k}`}
                      onCommit={(v) => save({ [k]: v })}
                    />
                  ) : (
                    <TextField
                      key={k}
                      label={t(`finish.field.${k}`)}
                      value={(value as string | null | undefined) ?? ''}
                      placeholder={placeholder}
                      suggestions={suggestions(k)}
                      testId={`finish-${k}`}
                      onCommit={(v) => save({ [k]: v.trim() || null })}
                    />
                  );
                })}
              </div>
            </fieldset>
          ))}
          <div className="finish-actions">
            {sources.length > 0 && (
              <SelectField
                label={t('finish.copy')}
                value=""
                testId="finish-copy"
                options={[['', t('finish.copyPick')], ...sources]}
                onChange={copyFrom}
              />
            )}
            <Action
              reason={chosen.some((id) => p.rooms[id]!.finish) ? undefined : t('finish.nothing')}
              onClick={() =>
                save(Object.fromEntries([...FINISH_SLOTS, ...SIZES].map((k) => [k, null])))
              }
            >
              {t('finish.clear')}
            </Action>
          </div>
          <p className="hint">{t('finish.fieldNote')}</p>
        </div>
      )}
      {issues.length > 0 && (
        <ul data-testid="finish-issues">
          {issues.map((x) => (
            <li key={x.code + x.roomId}>
              {names.get(x.roomId)}: {t(`finish.issue.${x.code}`)}
              {x.lengthMm !== undefined && ` (${fmt(x.lengthMm / 1000)} m)`}
            </li>
          ))}
        </ul>
      )}
      <h4>{t('finish.materials')}</h4>
      {empty ? (
        <p>{t('finish.nothing')}</p>
      ) : (
        <>
          <label className="finish-waste">
            {t('finish.groupWaste')}
            <Decimal
              label={t('finish.groupWaste')}
              value={p.costSettings?.wastePct?.['finish']}
              max={100}
              commit={(pct) => dispatch(setGroupWaste({ group: 'finish', pct }))}
            />
          </label>
          <div className="finish-scroll">
            <table className="ui-table" data-testid="finish-materials">
              <thead>
                <tr>
                  <th>{t('budget.item')}</th>
                  <th>{t('finish.qty')}</th>
                  <th>{t('cost.wastePct')}</th>
                  <th>{t('cost.packQty')}</th>
                  <th>{t('cost.buyQty')}</th>
                  <th>{t('finish.packs')}</th>
                </tr>
              </thead>
              <tbody>
                {materials.map((l) => {
                  const cost = lineCost(p, l);
                  const { name, unit } = bomRow(p, l, t);
                  const packs = packsOf(cost);
                  const own = p.costItems?.[l.key];
                  return (
                    <tr key={l.key}>
                      <td>{name}</td>
                      <td>
                        {fmt(l.qty)} {unit}
                      </td>
                      <td>
                        <Decimal
                          label={`${t('cost.wastePct')} · ${name}`}
                          value={own?.wastePct}
                          max={100}
                          placeholder={
                            cost.wastePct === null ? '—' : cost.wastePct.toLocaleString('cs-CZ')
                          }
                          commit={(wastePct) => dispatch(updateCostItem({ key: l.key, wastePct }))}
                        />
                      </td>
                      <td>
                        <Decimal
                          label={`${t('cost.packQty')} · ${name}`}
                          value={own?.packQty}
                          placeholder={
                            cost.packQty === null ? '—' : cost.packQty.toLocaleString('cs-CZ')
                          }
                          commit={(packQty) =>
                            dispatch(updateCostItem({ key: l.key, packQty: packQty || null }))
                          }
                        />
                      </td>
                      <td>
                        {fmt(cost.buyQty)} {unit}
                      </td>
                      <td>{packs === null ? '—' : packs.toLocaleString('cs-CZ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Action
            onClick={() => {
              onClose();
              runFunction('budget.summary');
            }}
          >
            {t('finish.budget')}
          </Action>
        </>
      )}
      <p className="hint">{t('finish.note')}</p>
    </Window>
  );
}
