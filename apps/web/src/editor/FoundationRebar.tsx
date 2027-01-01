import {
  BAR_REFS,
  BAR_SHAPES,
  type BarGroup,
  type BarPlacing,
  type BarShape,
  type BarTarget,
  type BarType,
  type Id,
  removeBarType,
  removeBars,
  saveBarType,
  saveBars,
} from '@ed/core';
import {
  type RebarCut,
  type RebarItem,
  canCheckVertical,
  foundationBlocks,
  foundationRebar,
  foundationTakeoff,
} from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { EditTable } from './EditTable';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number, digits = 0) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const PLACINGS = ['along', 'across', 'corner', 'single'] as const;
const NO_SHAPE: BarShape = {
  kind: 'straight',
  developedMm: null,
  legsMm: [],
  ref: 'sum',
  radiusMm: null,
  bends: 0,
  hooksMm: 0,
};
/** Prázdné umístění; čísla doplní uživatel. */
const emptyPlacing = (kind: BarPlacing['kind']): BarPlacing =>
  kind === 'along'
    ? {
        ...{ kind, levels: [], rows: [], startAddMm: null, endAddMm: null },
        ...{ lapZones: null, staggerMm: null },
      }
    : kind === 'across'
      ? { kind, perPosition: 1, rule: emptyRule('spacing') }
      : kind === 'corner'
        ? { kind, perCorner: 1 }
        : { kind, count: 1 };
type Rule = Extract<BarPlacing, { kind: 'across' }>['rule'];
const RULES = ['spacing', 'zones', 'cavities', 'manual'] as const;
const emptyRule = (kind: Rule['kind']): Rule =>
  kind === 'spacing'
    ? { kind, firstMm: null, lastMm: null, spacingMm: null }
    : kind === 'zones'
      ? { kind, zones: [] }
      : kind === 'cavities'
        ? { kind, every: 1 }
        : { kind, atMm: [] };
const same = (a: BarTarget, b: BarTarget) => targetKey(a) === targetKey(b);
const targetKey = (x: BarTarget) =>
  x.kind === 'strip' ? `strip/${x.stripId}/${x.runId ?? ''}` : `blocks/${x.wallId ?? ''}`;

/** Konstrukce, na které jde výztuž zadat, s názvem. */
function useTargets(): { target: BarTarget; name: string }[] {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const walls = foundationBlocks(p).walls;
  const metres = (mm: number) => `${fmt(mm / 1000, 3)} m`;
  return [
    ...foundationTakeoff(p).strips.flatMap(({ strip, runs }) => [
      {
        target: { kind: 'strip' as const, stripId: strip.id, runId: null },
        name: t('foundation.rebar.target.strip', { name: strip.name }),
      },
      ...(runs.length > 1 ? runs : []).map((r, i) => ({
        target: { kind: 'strip' as const, stripId: strip.id, runId: r.id },
        name: t('foundation.rebar.target.part', {
          name: strip.name,
          n: i + 1,
          length: metres(r.axisM * 1000),
        }),
      })),
    ]),
    ...(walls.length
      ? [
          {
            target: { kind: 'blocks' as const, wallId: null },
            name: t('foundation.rebar.target.blocks'),
          },
        ]
      : []),
    ...(walls.length > 1 ? walls : []).map((w, i) => ({
      target: { kind: 'blocks' as const, wallId: w.wall.id },
      name: t('foundation.rebar.target.part', {
        name: t('foundation.blocks.tab'),
        n: i + 1,
        length: metres(w.lengthMm),
      }),
    })),
  ];
}

/** Výztuž pasů a ztraceného bednění po prutech. */
export function FoundationRebar({
  selected,
  onSelect,
}: {
  selected: Id | null;
  onSelect: (id: Id | null) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const result = foundationRebar(p);
  const types = p.foundation?.barTypes ?? [];
  const item = result.items.find((x) => x.group.id === selected);
  const mark = (id: Id) => result.items.find((x) => x.group.id === id)?.group.mark ?? '';
  const sum = (key: 'metres' | 'kg') =>
    result.items.reduce<number | null>((n, x) => {
      const v = x[key];
      return n === null || v === null ? null : n + v;
    }, 0);
  return (
    <div data-testid="foundation-rebar">
      <h4>{t('foundation.rebar.title')}</h4>
      <p className="hint">{t('foundation.rebar.hint')}</p>
      <States />
      <Steels types={types} used={new Set(result.items.map((x) => x.type.id))} />
      {types.length > 0 && <NewItem types={types} onAdd={onSelect} />}
      {result.items.length > 0 && (
        <>
          <h5>{t('foundation.rebar.items')}</h5>
          <ul className="foundation-runs">
            {result.items.map((x) => (
              <li key={x.group.id}>
                <button
                  type="button"
                  aria-pressed={x === item}
                  data-testid="rebar-item"
                  onClick={() => onSelect(x === item ? null : x.group.id)}
                >
                  <b>
                    {x.group.mark}
                    {x.group.name && ` · ${x.group.name}`}
                  </b>
                  <small>
                    <Amounts item={x} />
                  </small>
                </button>
              </li>
            ))}
          </ul>
          <p data-testid="rebar-total">
            <b>
              {t('foundation.rebar.total', { m: fmt(sum('metres')!, 3) })}
              {' · '}
              {sum('kg') === null
                ? t('foundation.rebar.noKg')
                : t('foundation.rebar.kg', { kg: fmt(sum('kg')!, 2) })}
            </b>
          </p>
        </>
      )}
      {result.verticalModel.conflicts.length > 0 && (
        <ul className="foundation-issues" data-testid="bar-conflicts">
          {result.verticalModel.conflicts.map(({ a, b, count, first }) => (
            <li key={a + '/' + b}>
              {t('foundation.rebar.conflict', {
                n: count,
                x: fmt(first.x, 1),
                y: fmt(first.y, 1),
                from: fmt(first.z0, 1),
                to: fmt(first.z1, 1),
              })}{' '}
              {[...new Set([a, b])].map((id) => (
                <Action key={id} small onClick={() => onSelect(id)}>
                  {mark(id)}
                </Action>
              ))}
            </li>
          ))}
        </ul>
      )}
      {result.issues.length > 0 && (
        <ul className="foundation-issues" data-testid="rebar-issues">
          {result.issues.map((x) => (
            <li key={`${x.groupId}:${x.code}`}>
              ⚠ {mark(x.groupId)}: {t(`foundation.rebar.issue.${x.code}`, { n: x.n ?? 0 })}{' '}
              {x.groupId !== selected && (
                <Action small onClick={() => onSelect(x.groupId)}>
                  {t('foundation.rebar.show')}
                </Action>
              )}
            </li>
          ))}
        </ul>
      )}
      {item && (
        <Item key={item.group.id} item={item} types={types} onClose={() => onSelect(null)} />
      )}
      {result.cuts.length > 0 && (
        <Disclosure
          reveal={false}
          testId="rebar-cuts"
          summary={t('foundation.rebar.cuts', {
            n: result.cuts.reduce((n, x) => n + x.plan.units, 0),
          })}
        >
          {result.cuts.map((x) => (
            <Cut key={`${x.type.id}:${x.stage}`} cut={x} />
          ))}
        </Disclosure>
      )}
    </div>
  );
}

/** U každé konstrukce: bez zadání, orientačně, nebo po prutech. */
function States() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const f = p.foundation;
  const { strips, walls } = foundationRebar(p);
  const text = (bars: boolean, kgPerM: number | null) =>
    bars
      ? t('foundation.rebar.state.bars')
      : kgPerM === null
        ? t('foundation.rebar.state.none')
        : t('foundation.rebar.state.estimate', { kg: fmt(kgPerM, 2) });
  const blocks = new Map<string, number>();
  for (const w of f?.blockWalls ?? []) {
    const key = text(walls.has(w.id), w.rebarKgPerM);
    blocks.set(key, (blocks.get(key) ?? 0) + 1);
  }
  if (!f?.strips.length && !blocks.size)
    return <p className="hint">{t('foundation.rebar.nothing')}</p>;
  return (
    <ul data-testid="rebar-states">
      {f?.strips.map((s) => (
        <li key={s.id}>
          {s.name}: {text(strips.has(s.id), s.rebarKgPerM)}
        </li>
      ))}
      {[...blocks].map(([key, n]) => (
        <li key={key}>
          {t('foundation.rebar.state.blocks', { n })}: {key}
        </li>
      ))}
    </ul>
  );
}

function Amounts({ item: x }: { item: RebarItem }) {
  const { t } = useTranslation();
  return (
    <>
      {[
        `⌀${fmt(x.type.diameterMm, 1)}`,
        ...x.pieces.map((v) => t('foundation.rebar.pieces', { n: fmt(v.count), mm: fmt(v.mm, 1) })),
        t('foundation.rebar.metres', { m: fmt(x.metres, 3) }),
        x.kg !== null && t('foundation.rebar.kg', { kg: fmt(x.kg, 2) }),
        x.laps > 0 && t('foundation.rebar.laps', { n: x.laps }),
      ]
        .filter(Boolean)
        .join(' · ')}
    </>
  );
}

const STEEL = ['name', 'diameterMm', 'kgPerM', 'lengthMm'] as const;
/** Oceli podle projektu statika a nabídky dodavatele. */
function Steels({ types, used }: { types: BarType[]; used: Set<Id> }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [d, set] = useState<Partial<Record<(typeof STEEL)[number], string>>>({});
  const num = (k: (typeof STEEL)[number]) => toNumber(d[k]?.trim() || 'x');
  const optional = (k: (typeof STEEL)[number]) => !d[k]?.trim() || num(k) > 0;
  const ready =
    !!d.name?.trim() && num('diameterMm') > 0 && optional('kgPerM') && optional('lengthMm');
  return (
    <Disclosure
      reveal={!types.length}
      testId="rebar-steels"
      summary={t('foundation.rebar.steels', { n: types.length })}
    >
      {types.map((x) => (
        <Steel key={x.id} value={x} used={used.has(x.id)} />
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          dispatch(
            saveBarType({
              name: d.name!.trim(),
              diameterMm: num('diameterMm'),
              kgPerM: num('kgPerM') || null,
              lengthsMm: num('lengthMm') ? [num('lengthMm')] : [],
            }),
          );
          set({});
        }}
      >
        {STEEL.map((k) => (
          <label key={k}>
            {t(`foundation.rebar.steel.${k}`)}
            <input
              value={d[k] ?? ''}
              {...(k !== 'name' && { inputMode: 'decimal' as const })}
              data-testid={`steel-${k}`}
              onChange={(e) => set({ ...d, [k]: e.target.value })}
            />
          </label>
        ))}
        <button disabled={!ready} data-testid="steel-add">
          {t('foundation.rebar.steelAdd')}
        </button>
      </form>
    </Disclosure>
  );
}

function Steel({ value: x, used }: { value: BarType; used: boolean }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const save = (c: Partial<Omit<BarType, 'id'>>) => dispatch(saveBarType({ id: x.id, ...c }));
  return (
    <details data-testid="steel">
      <summary>
        {x.name} ⌀{fmt(x.diameterMm, 1)}
      </summary>
      <div className="heat-fields">
        <TextField
          label={t('foundation.rebar.steel.name')}
          value={x.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <NumberField
          label={t('foundation.rebar.steel.diameterMm')}
          min={0.1}
          value={x.diameterMm}
          onCommit={(diameterMm) => save({ diameterMm })}
        />
        <OptionalNumberField
          label={t('foundation.rebar.steel.kgPerM')}
          min={0.0001}
          value={x.kgPerM}
          placeholder={t('foundation.unset')}
          onCommit={(kgPerM) => save({ kgPerM })}
        />
        <TextField
          label={t('foundation.rebar.steel.source')}
          value={x.source}
          onCommit={(v) => save({ source: v.trim() })}
        />
        {(['lapMm', 'minPieceMm'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`foundation.rebar.steel.${k}`)}
            min={1}
            value={x[k]}
            placeholder={t('foundation.unset')}
            testId={`steel-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        <NumberField
          label={t('foundation.rebar.steel.kerfMm')}
          min={0}
          value={x.kerfMm}
          onCommit={(kerfMm) => save({ kerfMm })}
        />
      </div>
      <h5>{t('foundation.rebar.steel.lengths')}</h5>
      <EditTable<{ mm: number }>
        testId="steel-length"
        columns={[{ key: 'mm', label: t('foundation.rebar.steel.lengthMm') }]}
        rows={x.lengthsMm.map((mm) => ({ mm }))}
        addLabel={t('foundation.rebar.steel.lengthAdd')}
        onChange={(rows) => save({ lengthsMm: rows.map((v) => v.mm) })}
      />
      <h5>{t('foundation.rebar.steel.stock')}</h5>
      <EditTable<BarType['stock'][number]>
        testId="steel-stock"
        columns={(['lengthMm', 'count'] as const).map((key) => ({
          key,
          label: t(`foundation.rebar.stock.${key}`),
        }))}
        rows={x.stock}
        addLabel={t('foundation.rebar.stock.add')}
        onChange={(stock) => save({ stock })}
      />
      {!used && (
        <Action small kind="danger" onClick={() => dispatch(removeBarType({ id: x.id }))}>
          {t('foundation.rebar.steelRemove')}
        </Action>
      )}
    </details>
  );
}

function NewItem({ types, onAdd }: { types: BarType[]; onAdd: (id: Id) => void }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const targets = useTargets();
  const [mark, setMark] = useState('');
  const [typeId, setType] = useState<string>(types[0]!.id);
  const [kind, setKind] = useState<BarPlacing['kind']>('along');
  const [where, setWhere] = useState('');
  const type = types.find((x) => x.id === typeId) ?? types[0]!;
  const target = (targets.find((x) => targetKey(x.target) === where) ?? targets[0])?.target;
  if (!target) return null;
  return (
    <form
      className="heat-fields"
      onSubmit={(e) => {
        e.preventDefault();
        if (!mark.trim()) return;
        const before = new Set(
          useProjectStore.getState().project.foundation?.bars.map((x) => x.id),
        );
        dispatch(
          saveBars({
            mark: mark.trim(),
            typeId: type.id,
            targets: [target],
            placing: emptyPlacing(kind),
            shape: kind === 'along' ? null : NO_SHAPE,
          }),
        );
        const added = useProjectStore
          .getState()
          .project.foundation?.bars.find((x) => !before.has(x.id));
        if (!added) return;
        onAdd(added.id);
        setMark('');
      }}
    >
      <label>
        {t('foundation.rebar.mark')}
        <input value={mark} data-testid="rebar-mark" onChange={(e) => setMark(e.target.value)} />
      </label>
      <SelectField
        label={t('foundation.rebar.type')}
        value={type.id}
        options={types.map((x) => [x.id, `${x.name} ⌀${fmt(x.diameterMm, 1)}`])}
        onChange={setType}
        testId="rebar-type"
      />
      <SelectField
        label={t('foundation.rebar.placing')}
        value={kind}
        options={PLACINGS.map((k) => [k, t(`foundation.rebar.kind.${k}`)])}
        onChange={(v) => setKind(v as BarPlacing['kind'])}
        testId="rebar-kind"
      />
      <SelectField
        label={t('foundation.rebar.where')}
        value={targetKey(target)}
        options={targets.map((x) => [targetKey(x.target), x.name])}
        onChange={setWhere}
        testId="rebar-where"
      />
      <button disabled={!mark.trim()} data-testid="rebar-add">
        {t('foundation.rebar.add')}
      </button>
    </form>
  );
}

function Item({
  item,
  types,
  onClose,
}: {
  item: RebarItem;
  types: BarType[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const targets = useTargets();
  const { group: g } = item;
  const save = (c: Partial<Omit<BarGroup, 'id'>>) => dispatch(saveBars({ id: g.id, ...c }));
  const free = targets.filter((x) => !g.targets.some((v) => same(v, x.target)));
  return (
    <div className="foundation-run" data-testid="rebar-edit">
      <h5>{t('foundation.rebar.edit', { mark: g.mark })}</h5>
      <Section item={item} />
      <div className="heat-fields">
        <TextField
          label={t('foundation.rebar.mark')}
          value={g.mark}
          onCommit={(v) => v.trim() && save({ mark: v.trim() })}
        />
        <TextField
          label={t('foundation.rebar.name')}
          value={g.name}
          onCommit={(v) => save({ name: v.trim() })}
        />
        <SelectField
          label={t('foundation.rebar.type')}
          value={g.typeId}
          options={types.map((x) => [x.id, `${x.name} ⌀${fmt(x.diameterMm, 1)}`])}
          onChange={(v) => save({ typeId: v as Id })}
        />
        <OptionalNumberField
          label={t('foundation.rebar.cover')}
          min={0}
          value={g.coverMm}
          placeholder={t('foundation.unset')}
          testId="rebar-cover"
          onCommit={(coverMm) => save({ coverMm })}
        />
        <OptionalNumberField
          label={t('foundation.blocks.stage')}
          integer
          min={1}
          max={99}
          value={g.stage}
          placeholder={t('foundation.unset')}
          onCommit={(stage) => save({ stage })}
        />
        <TextField
          label={t('foundation.rebar.note')}
          value={g.note}
          onCommit={(v) => save({ note: v.trim() })}
        />
      </div>
      <h5>{t('foundation.rebar.where')}</h5>
      <ul className="foundation-picks" data-testid="rebar-targets">
        {g.targets.map((x) => (
          <li key={targetKey(x)}>
            {targets.find((v) => same(v.target, x))?.name ?? t('foundation.rebar.target.lost')}{' '}
            {g.targets.length > 1 && (
              <Action small onClick={() => save({ targets: g.targets.filter((v) => !same(v, x)) })}>
                {t('foundation.rebar.targetRemove')}
              </Action>
            )}
          </li>
        ))}
      </ul>
      {free.length > 0 && (
        <SelectField
          label={t('foundation.rebar.targetAdd')}
          value=""
          options={[
            ['', t('foundation.rebar.targetPick')],
            ...free.map((x): [string, string] => [targetKey(x.target), x.name]),
          ]}
          onChange={(v) => {
            const next = free.find((x) => targetKey(x.target) === v);
            if (next) save({ targets: [...g.targets, next.target] });
          }}
          testId="rebar-target-add"
        />
      )}
      <Placing item={item} save={(placing) => save({ placing })} />
      {g.shape && <Shape value={g.shape} save={(shape) => save({ shape })} />}
      {canCheckVertical(g) && (
        <OptionalNumberField
          label={t('foundation.rebar.vertical.start')}
          min={-100000}
          max={100000}
          value={g.verticalStartMm ?? null}
          placeholder={t('foundation.rebar.vertical.empty')}
          testId="rebar-start-z"
          onCommit={(verticalStartMm) => save({ verticalStartMm })}
        />
      )}
      {item.vertical && (
        <div data-testid="rebar-height">
          {item.vertical.endMm === null ? (
            t('foundation.rebar.vertical.noLength')
          ) : (
            <>
              <b>{t('foundation.rebar.vertical.end', { n: fmt(item.vertical.endMm, 2) })}</b>
              {!item.vertical.zones.length && <p>{t('foundation.rebar.vertical.noPositions')}</p>}
              <ul>
                {item.vertical.zones.map((z, i) => (
                  <li key={i}>
                    {t('foundation.rebar.vertical.at', {
                      n: z.positions,
                      x: fmt(z.first.x),
                      y: fmt(z.first.y),
                    })}
                    {z.wallDeltaMm !== null &&
                      ' · ' + t('foundation.rebar.vertical.wall', { n: fmt(z.wallDeltaMm, 2) })}
                    {' · '}
                    {z.gapMm === null
                      ? t(`foundation.rebar.vertical.${z.slab}`)
                      : z.gapMm > 0
                        ? t('foundation.rebar.vertical.gap', { n: fmt(z.gapMm, 2) })
                        : t('foundation.rebar.vertical.inside', { n: fmt(z.insideMm!, 2) })}
                    {!!z.aboveMm &&
                      ' · ' + t('foundation.rebar.vertical.above', { n: fmt(z.aboveMm, 2) })}
                  </li>
                ))}
              </ul>
              <small>{t('foundation.rebar.vertical.note')}</small>
            </>
          )}
        </div>
      )}
      <p data-testid="rebar-result">
        <Amounts item={item} />
      </p>
      <Action
        small
        kind="danger"
        data-testid="rebar-remove"
        onClick={() => {
          dispatch(removeBars({ id: g.id }));
          onClose();
        }}
      >
        {t('foundation.rebar.remove')}
      </Action>
    </div>
  );
}

function Placing({ item, save }: { item: RebarItem; save: (v: BarPlacing) => void }) {
  const { t } = useTranslation();
  const { placing: x, targets } = item.group;
  const number = (key: string, value: number, onCommit: (v: number) => void) => (
    <NumberField
      label={t(`foundation.rebar.${key}`)}
      integer
      min={1}
      value={value}
      testId={`rebar-${key}`}
      onCommit={onCommit}
    />
  );
  if (x.kind === 'corner')
    return (
      <div className="heat-fields">
        {number('perCorner', x.perCorner, (perCorner) => save({ ...x, perCorner }))}
      </div>
    );
  if (x.kind === 'single')
    return (
      <div className="heat-fields">
        {number('count', x.count, (count) => save({ ...x, count }))}
      </div>
    );
  if (x.kind === 'along')
    return (
      <>
        {(targets.some((v) => v.kind === 'strip') || x.levels.length > 0) && (
          <>
            <h5>{t('foundation.rebar.levels')}</h5>
            <EditTable<(typeof x.levels)[number]>
              testId="rebar-level"
              columns={(['fromBottomMm', 'count'] as const).map((key) => ({
                key,
                label: t(`foundation.rebar.level.${key}`),
              }))}
              rows={x.levels}
              addLabel={t('foundation.rebar.level.add')}
              onChange={(levels) => save({ ...x, levels })}
            />
          </>
        )}
        {(targets.some((v) => v.kind === 'blocks') || x.rows.length > 0) && (
          <>
            <h5>{t('foundation.rebar.rows')}</h5>
            <EditTable<(typeof x.rows)[number]>
              testId="rebar-row"
              columns={(['row', 'count'] as const).map((key) => ({
                key,
                label: t(`foundation.rebar.row.${key}`),
              }))}
              rows={x.rows}
              addLabel={t('foundation.rebar.row.add')}
              onChange={(rows) => save({ ...x, rows })}
            />
          </>
        )}
        <div className="heat-fields">
          {(['startAddMm', 'endAddMm', 'staggerMm'] as const).map((k) => (
            <OptionalNumberField
              key={k}
              label={t(`foundation.rebar.${k}`)}
              value={x[k]}
              placeholder={t('foundation.unset')}
              testId={`rebar-${k}`}
              onCommit={(v) => save({ ...x, [k]: v })}
            />
          ))}
        </div>
        <Disclosure
          reveal={false}
          testId="rebar-lap-zones"
          summary={t('foundation.rebar.lapZones', { n: x.lapZones?.length ?? 0 })}
        >
          <p className="hint">{t('foundation.rebar.lapHint')}</p>
          <EditTable<{ fromMm: number; toMm: number }>
            testId="rebar-lap-zone"
            columns={(['fromMm', 'toMm'] as const).map((key) => ({
              key,
              label: t(`foundation.rebar.zone.${key}`),
            }))}
            rows={x.lapZones ?? []}
            addLabel={t('foundation.rebar.zone.add')}
            onChange={(rows) => save({ ...x, lapZones: rows.length ? rows : null })}
          />
        </Disclosure>
      </>
    );
  const { rule } = x;
  const setRule = (v: Rule) => save({ ...x, rule: v });
  return (
    <>
      <div className="heat-fields">
        {number('perPosition', x.perPosition, (perPosition) => save({ ...x, perPosition }))}
        <SelectField
          label={t('foundation.rebar.positions')}
          value={rule.kind}
          options={RULES.map((k) => [k, t(`foundation.rebar.rule.${k}`)])}
          onChange={(v) => setRule(emptyRule(v as Rule['kind']))}
          testId="rebar-rule"
        />
        {rule.kind === 'spacing' &&
          (['firstMm', 'lastMm', 'spacingMm'] as const).map((k) => (
            <OptionalNumberField
              key={k}
              label={t(`foundation.rebar.${k}`)}
              min={k === 'spacingMm' ? 1 : 0}
              value={rule[k]}
              placeholder={t('foundation.unset')}
              testId={`rebar-${k}`}
              onCommit={(v) => setRule({ ...rule, [k]: v })}
            />
          ))}
        {rule.kind === 'cavities' &&
          number('every', rule.every, (every) => setRule({ ...rule, every }))}
      </div>
      {rule.kind === 'zones' && (
        <EditTable<(typeof rule.zones)[number]>
          testId="rebar-zone"
          columns={(['fromMm', 'toMm', 'spacingMm'] as const).map((key) => ({
            key,
            label: t(`foundation.rebar.zone.${key}`),
          }))}
          rows={rule.zones}
          addLabel={t('foundation.rebar.zone.add')}
          onChange={(zones) => setRule({ ...rule, zones })}
        />
      )}
      {rule.kind === 'manual' && (
        <EditTable<{ mm: number }>
          testId="rebar-at"
          columns={[{ key: 'mm', label: t('foundation.rebar.atMm') }]}
          rows={rule.atMm.map((mm) => ({ mm }))}
          addLabel={t('foundation.rebar.atAdd')}
          onChange={(rows) => setRule({ ...rule, atMm: rows.map((v) => v.mm) })}
        />
      )}
      {item.moved && (
        <p>
          {t('foundation.rebar.allowed', { n: item.allowed!.length })}{' '}
          <Action
            small
            data-testid="rebar-to-cavities"
            onClick={() => setRule({ kind: 'manual', atMm: item.moved! })}
          >
            {t('foundation.rebar.toCavities', { n: item.moved.length })}
          </Action>
        </p>
      )}
    </>
  );
}

function Shape({ value: x, save }: { value: BarShape; save: (v: BarShape) => void }) {
  const { t } = useTranslation();
  const bent = x.developedMm === null;
  return (
    <>
      <h5>{t('foundation.rebar.shape')}</h5>
      <Sketch value={x} />
      <div className="heat-fields">
        <SelectField
          label={t('foundation.rebar.shapeKind')}
          value={x.kind}
          options={BAR_SHAPES.map((k) => [k, t(`foundation.rebar.shapes.${k}`)])}
          onChange={(v) => save({ ...x, kind: v as BarShape['kind'] })}
          testId="rebar-shape"
        />
        <OptionalNumberField
          label={t('foundation.rebar.developedMm')}
          min={1}
          value={x.developedMm}
          placeholder={t('foundation.unset')}
          testId="rebar-developed"
          onCommit={(developedMm) => save({ ...x, developedMm })}
        />
        {bent && (
          <>
            <SelectField
              label={t('foundation.rebar.ref')}
              value={x.ref}
              options={BAR_REFS.map((k) => [k, t(`foundation.rebar.refs.${k}`)])}
              onChange={(v) => save({ ...x, ref: v as BarShape['ref'] })}
              testId="rebar-ref"
            />
            {x.ref !== 'sum' && (
              <>
                <NumberField
                  label={t('foundation.rebar.bends')}
                  integer
                  min={0}
                  value={x.bends}
                  onCommit={(bends) => save({ ...x, bends })}
                />
                <OptionalNumberField
                  label={t('foundation.rebar.radiusMm')}
                  min={0}
                  value={x.radiusMm}
                  placeholder={t('foundation.unset')}
                  onCommit={(radiusMm) => save({ ...x, radiusMm })}
                />
              </>
            )}
            <NumberField
              label={t('foundation.rebar.hooksMm')}
              min={0}
              value={x.hooksMm}
              onCommit={(hooksMm) => save({ ...x, hooksMm })}
            />
          </>
        )}
      </div>
      {bent ? (
        <EditTable<{ mm: number }>
          testId="rebar-leg"
          columns={[{ key: 'mm', label: t('foundation.rebar.legMm') }]}
          rows={x.legsMm.map((mm) => ({ mm }))}
          addLabel={t('foundation.rebar.legAdd')}
          onChange={(rows) => save({ ...x, legsMm: rows.map((v) => v.mm) })}
        />
      ) : (
        <p className="hint">{t('foundation.rebar.developedHint')}</p>
      )}
    </>
  );
}

/** Směry ramen v náčrtu; délky jsou jen v popiscích, náčrt není v měřítku. */
const PATHS: Partial<Record<BarShape['kind'], [number, number][]>> = {
  straight: [
    [10, 40],
    [150, 40],
  ],
  l: [
    [30, 10],
    [30, 70],
    [140, 70],
  ],
  u: [
    [30, 10],
    [30, 70],
    [130, 70],
    [130, 10],
  ],
  stirrup: [
    [30, 10],
    [30, 70],
    [130, 70],
    [130, 10],
    [30, 10],
  ],
};
function Sketch({ value: x }: { value: BarShape }) {
  const { t } = useTranslation();
  const path = PATHS[x.kind];
  if (!path) return null;
  return (
    <svg
      viewBox="-30 -4 220 96"
      className="rebar-sketch"
      role="img"
      aria-label={t('foundation.rebar.shape')}
      data-testid="rebar-sketch"
    >
      <path d={`M${path.map((v) => v.join(' ')).join('L')}`} />
      {path.slice(1).map((b, i) => {
        const a = path[i]!;
        const mm = path.length === 2 ? (x.developedMm ?? x.legsMm[0]) : x.legsMm[i];
        const flat = a[1] === b[1];
        return (
          mm !== undefined && (
            <text
              key={i}
              x={(a[0] + b[0]) / 2 + (flat ? 0 : a[0] < 80 ? -6 : 6)}
              y={(a[1] + b[1]) / 2 + (flat ? (a[1] < 40 ? -4 : 13) : 3)}
              textAnchor={flat ? 'middle' : a[0] < 80 ? 'end' : 'start'}
            >
              {fmt(mm, 1)}
            </text>
          )
        );
      })}
    </svg>
  );
}

/** Příčný řez první vybranou konstrukcí se všemi jejími podélnými pruty. */
function Section({ item }: { item: RebarItem }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [target] = item.group.targets;
  const cover = item.group.coverMm;
  const strip =
    target?.kind === 'strip' ? p.foundation!.strips.find((x) => x.id === target.stripId) : null;
  const wall =
    target?.kind === 'blocks'
      ? foundationBlocks(p).walls.find((x) => !target.wallId || x.wall.id === target.wallId)
      : null;
  const width = strip?.widthMm ?? wall?.type.widthMm;
  const height = strip
    ? strip.heightMm
    : wall?.rows.length
      ? wall.rows.at(-1)!.z1 - wall.rows[0]!.z0
      : 0;
  if (!width || !height) return null;
  const base = wall?.rows[0]?.z0 ?? 0;
  const covers = (x: BarTarget) =>
    strip
      ? x.kind === 'strip' && x.stripId === strip.id
      : x.kind === 'blocks' && (!x.wallId || x.wallId === wall?.wall.id);
  const dots = foundationRebar(p).items.flatMap(({ group, type }) => {
    const { placing } = group;
    if (placing.kind !== 'along' || !group.targets.some(covers)) return [];
    const side = (group.coverMm ?? width * 0.15) + type.diameterMm / 2;
    return (
      strip
        ? placing.levels.map((v) => ({ z: v.fromBottomMm, count: v.count }))
        : placing.rows.flatMap((v) => {
            const r = wall!.rows[v.row - 1];
            return r ? [{ z: (r.z0 + r.z1) / 2 - base, count: v.count }] : [];
          })
    ).flatMap(({ z, count }) =>
      Array.from({ length: Math.min(count, 30) }, (_, i) => ({
        on: group === item.group,
        z,
        x: count === 1 ? width / 2 : side + ((width - 2 * side) * i) / (count - 1),
        r: type.diameterMm / 2,
      })),
    );
  });
  const k = Math.min(170 / width, 130 / height);
  return (
    <svg
      viewBox={`${Math.min(-44, (width * k - 300) / 2)} -8 ${Math.max(300, width * k + 88)} ${height * k + 30}`}
      className="block-section"
      role="img"
      aria-label={t('foundation.rebar.section')}
      data-testid="rebar-section"
    >
      <rect width={width * k} height={height * k} fill="#e6eaee" stroke="#556e82" />
      {wall?.rows.slice(1).map((r) => (
        <path
          key={r.z0}
          d={`M0 ${(height - (r.z0 - base)) * k}h${width * k}`}
          stroke="#7a4a21"
          strokeDasharray="4 3"
        />
      ))}
      {cover !== null && cover * 2 < Math.min(width, height) && (
        <rect
          x={cover * k}
          y={cover * k}
          width={(width - 2 * cover) * k}
          height={(height - 2 * cover) * k}
          fill="none"
          stroke="#1672c5"
          strokeDasharray="3 3"
        />
      )}
      {dots.map((d, i) => (
        <circle
          key={i}
          cx={d.x * k}
          cy={(height - d.z) * k}
          r={Math.max(2.5, d.r * k)}
          fill={d.on ? '#c62020' : '#33465d'}
        />
      ))}
      <text x={(width * k) / 2} y={height * k + 13} textAnchor="middle" fontSize="10">
        {fmt(width)}
      </text>
      <text x={-6} y={(height * k) / 2 + 3} textAnchor="end" fontSize="10">
        {fmt(height)}
      </text>
    </svg>
  );
}

function Cut({ cut }: { cut: RebarCut }) {
  const { t } = useTranslation();
  const { plan, type } = cut;
  // stejně řezané tyče jsou jeden řádek
  const rows = new Map<string, { n: number; bin: (typeof plan.bins)[number] }>();
  for (const bin of plan.bins) {
    const pieces = [...bin.pieces].sort((a, b) => b.mm - a.mm || a.id.localeCompare(b.id));
    const key = JSON.stringify([bin.stock, bin.mm, pieces]);
    const row = rows.get(key);
    if (row) row.n++;
    else rows.set(key, { n: 1, bin: { ...bin, pieces } });
  }
  return (
    <div data-testid="rebar-cut">
      <h5>
        {type.name} ⌀{fmt(type.diameterMm, 1)}
        {cut.stage && ` · ${t('foundation.orders.stage', { n: cut.stage })}`}
      </h5>
      <p>
        {t('foundation.rebar.buy', { n: plan.units, mm: fmt(cut.stockMm) })}
        {cut.kg !== null && ` · ${t('foundation.rebar.kg', { kg: fmt(cut.kg, 2) })}`}
        {!plan.optimal && ` · ${t('foundation.rebar.notBest')}`}
      </p>
      {cut.tooLong > 0 && <p>⚠ {t('foundation.rebar.notCut', { n: cut.tooLong })}</p>}
      <ul className="rebar-bins">
        {[...rows].map(([key, { n, bin }]) => (
          <li key={key}>
            <div>
              {bin.pieces.map((v, i) => (
                <span key={i} style={{ flexGrow: v.mm }} title={`${v.id}: ${fmt(v.mm, 1)} mm`}>
                  {v.id}
                </span>
              ))}
              {bin.leftMm > 0.5 && <i style={{ flexGrow: bin.leftMm }} />}
            </div>
            <small>
              {t(bin.stock === 'new' ? 'foundation.rebar.bin' : 'foundation.rebar.binStock', {
                n,
                mm: fmt(bin.mm),
                pieces: bin.pieces.map((v) => fmt(v.mm, 1)).join(' + '),
                left: fmt(bin.leftMm, 1),
              })}
            </small>
          </li>
        ))}
      </ul>
    </div>
  );
}
