import {
  BLOCK_FILL_METHODS,
  BLOCK_JOINS,
  BLOCK_PIECE_KINDS,
  type BlockOpening,
  type FormBlockPiece,
  type FormBlockType,
  type FormBlockWall,
  type Id,
  addBlockWalls,
  removeBlockType,
  removeBlockWalls,
  saveBlockType,
  saveBlockWalls,
} from '@ed/core';
import {
  type BlockIssue,
  type BlockLayout,
  type BlockWallResult,
  foundationBlocks,
  foundationTakeoff,
} from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ProjectCard, listProjects, projectOf } from '../autosave';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { EditTable } from './EditTable';
import type { BlockView } from './FoundationBlocksMap';
import { FoundationLaying, LayingFields } from './FoundationLaying';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 0) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
export const toggleBlock = (list: readonly Id[], id: Id) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

/** Ztracené bednění nad pasem: typy tvárnic, úseky a jejich výšky. */
export function FoundationBlocks({
  layout,
  view,
  setView,
}: {
  layout: BlockLayout;
  view: BlockView;
  setView: (v: BlockView) => void;
}) {
  const selected = view.ids;
  const onSelect = (ids: Id[]) => setView({ ...view, ids, piece: null, mark: null });
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const types = p.foundation?.blockTypes ?? [];
  const { walls, issues } = foundationBlocks(p);
  const chosen = walls.filter((x) => selected.includes(x.wall.id));
  const strips = new Map(p.foundation?.strips.map((s) => [s.id, s.name]));
  const marks = useFoundationMarks();
  const nameOf = (x: BlockWallResult) =>
    `${marks.wall(x.wall.id)} · ${x.wall.place.kind === 'strip' ? (strips.get(x.wall.place.stripId) ?? '?') : t('foundation.blocks.own')} · ${fmt(x.lengthMm / 1000, 3)} m`;
  const issueText = (x: BlockIssue) =>
    t(`foundation.blocks.issue.${x.code}`, {
      mm: fmt(Math.abs(x.mm ?? 0)),
      area: fmt(x.areaM2 ?? 0, 3),
      context: x.code === 'target' && (x.mm ?? 0) < 0 ? 'over' : '',
    });
  // stejný nález na víc úsecích je jeden řádek
  const groups = new Map<string, Id[]>();
  for (const x of issues) {
    const key = issueText(x);
    groups.set(key, [...new Set([...(groups.get(key) ?? []), x.wallId])]);
  }
  return (
    <div data-testid="foundation-blocks">
      <h4>{t('foundation.blocks.title')}</h4>
      <p className="hint">{t('foundation.blocks.hint')}</p>
      <Types types={types} used={new Set(walls.map((x) => x.wall.typeId))} />
      {types.length > 0 && <AddWalls types={types} onAdd={onSelect} />}
      {walls.length > 0 && (
        <>
          <h5>{t('foundation.blocks.walls', { n: walls.length })}</h5>
          <div className="foundation-picks">
            <Action
              small
              data-testid="blocks-all"
              onClick={() => onSelect([...new Set(walls.map((x) => x.wall.id))])}
            >
              {t('foundation.blocks.all')}
            </Action>
            {selected.length > 0 && (
              <Action small onClick={() => onSelect([])}>
                {t('foundation.blocks.none')}
              </Action>
            )}
          </div>
          <ul className="foundation-runs">
            {walls.map((x, i) => (
              <li key={`${x.wall.id}:${i}`}>
                <button
                  type="button"
                  aria-pressed={selected.includes(x.wall.id)}
                  data-testid="block-run"
                  onClick={() => onSelect(toggleBlock(selected, x.wall.id))}
                >
                  <b>{nameOf(x)}</b>
                  <small>
                    {x.shape
                      ? t('foundation.blocks.rowsAt', {
                          name: x.type.name,
                          n: x.wall.rows,
                          from: fmt(x.shape.baseMm),
                          to: fmt(x.shape.topMm),
                        })
                      : t('foundation.blocks.lost')}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {groups.size > 0 && (
        <ul className="foundation-issues" data-testid="block-issues">
          {[...groups].map(([text, ids]) => (
            <li key={text}>
              ⚠ {text}{' '}
              <Action small onClick={() => onSelect(ids)}>
                {t('foundation.blocks.show', { n: ids.length })}
              </Action>
            </li>
          ))}
        </ul>
      )}
      {chosen.length > 0 && (
        <Walls
          key={chosen.map((x) => x.wall.id).join()}
          values={chosen}
          types={types}
          onRemove={() => {
            dispatch(removeBlockWalls({ ids: [...new Set(chosen.map((x) => x.wall.id))] }));
            onSelect([]);
          }}
        />
      )}
      {layout.pieces.length > 0 && (
        <FoundationLaying
          layout={layout}
          view={view}
          setView={setView}
          wallName={(id) => {
            const x = walls.find((v) => v.wall.id === id);
            return x ? nameOf(x) : '';
          }}
        />
      )}
    </div>
  );
}

function AddWalls({ types, onAdd }: { types: FormBlockType[]; onAdd: (ids: Id[]) => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const [typeId, setType] = useState<string>(types[0]!.id);
  const [strip, setStrip] = useState('');
  const [rows, setRows] = useState('');
  const type = types.find((x) => x.id === typeId) ?? types[0]!;
  const taken = new Set(
    p.foundation!.blockWalls.flatMap(({ place }) =>
      place.kind === 'strip' ? [`${place.stripId}/${place.runId}`] : [],
    ),
  );
  const strips = p.foundation!.strips;
  const places = [
    ...new Map(
      foundationTakeoff(p)
        .strips.filter((x) => !strip || x.strip.id === strip)
        .flatMap((x) => x.runs)
        .map((r) => [`${r.stripId}/${r.id}`, r]),
    ),
  ]
    .filter(([key]) => !taken.has(key))
    .map(([, r]) => ({ kind: 'strip' as const, stripId: r.stripId, runId: r.id }));
  const n = toNumber(rows || 'x');
  const ready = Number.isInteger(n) && n > 0 && n <= 100 && places.length > 0;
  return (
    <form
      className="heat-fields"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const before = new Set(p.foundation!.blockWalls.map((x) => x.id));
        dispatch(addBlockWalls({ typeId: type.id, places, rows: n }));
        const now = useProjectStore.getState().project.foundation?.blockWalls ?? [];
        onAdd(now.flatMap((x) => (before.has(x.id) ? [] : [x.id])));
        setRows('');
      }}
    >
      <SelectField
        label={t('foundation.blocks.type')}
        value={type.id}
        options={types.map((x) => [x.id, x.name])}
        onChange={setType}
        testId="blocks-type"
      />
      <SelectField
        label={t('foundation.blocks.strip')}
        value={strip}
        options={[
          ['', t('foundation.blocks.allStrips')],
          ...strips.map((s): [string, string] => [s.id, s.name]),
        ]}
        onChange={setStrip}
        testId="blocks-strip"
      />
      <label>
        {t('foundation.blocks.rows')}
        <input
          value={rows}
          inputMode="numeric"
          data-testid="blocks-rows"
          onChange={(e) => setRows(e.target.value)}
        />
      </label>
      <button disabled={!ready} data-testid="blocks-add">
        {t('foundation.blocks.add', { n: places.length })}
      </button>
      {!places.length && (
        <p className="hint">
          {t(strips.length ? 'foundation.blocks.noFree' : 'foundation.blocks.noStrip')}
        </p>
      )}
    </form>
  );
}

const ALIGN = ['axis', 'left', 'right'] as const;
/** Společná úprava vybraných úseků. */
function Walls({
  values,
  types,
  onRemove,
}: {
  values: BlockWallResult[];
  types: FormBlockType[];
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [first] = values;
  const { wall, target } = first!;
  const ids = [...new Set(values.map((x) => x.wall.id))];
  const save = (c: Omit<Parameters<typeof saveBlockWalls>[0], 'ids'>) =>
    dispatch(saveBlockWalls({ ids, ...c }));
  const numbers = ['offsetMm', ...(ids.length === 1 ? ['startExtMm', 'endExtMm'] : [])] as (
    'offsetMm' | 'startExtMm' | 'endExtMm'
  )[];
  const join = (k: 'startJoin' | 'endJoin') => (
    <SelectField
      label={t(`foundation.blocks.${k}`)}
      value={wall[k]}
      options={BLOCK_JOINS.map((v) => [v, t(`foundation.blocks.join.${v}`)])}
      onChange={(v) => save({ [k]: v as (typeof BLOCK_JOINS)[number] })}
      testId={`block-${k}`}
    />
  );
  return (
    <div className="foundation-run" data-testid="block-edit">
      <h5>{t('foundation.blocks.edit', { n: ids.length })}</h5>
      {ids.length > 1 && <p className="hint">{t('foundation.blocks.common')}</p>}
      {first!.shape && <Section value={first!} />}
      <div className="heat-fields">
        <SelectField
          label={t('foundation.blocks.type')}
          value={wall.typeId}
          options={types.map((x) => [x.id, x.name])}
          onChange={(v) => save({ typeId: v as Id })}
        />
        <NumberField
          label={t('foundation.blocks.rows')}
          integer
          min={1}
          value={wall.rows}
          testId="block-rows"
          onCommit={(rows) => save({ rows })}
        />
        <OptionalNumberField
          label={t('foundation.blocks.target')}
          value={wall.targetMm}
          placeholder={t('foundation.unset')}
          testId="block-target"
          onCommit={(targetMm) => save({ targetMm })}
        />
        {wall.place.kind === 'strip' && (
          <SelectField
            label={t('foundation.blocks.align')}
            value={wall.align}
            options={ALIGN.map((k) => [k, t(`foundation.blocks.alignTo.${k}`)])}
            onChange={(v) => save({ align: v as (typeof ALIGN)[number] })}
            testId="block-align"
          />
        )}
        {numbers.map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.blocks.${k}`)}
            value={wall[k]}
            testId={`block-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        {join('startJoin')}
        {join('endJoin')}
        <TextField
          label={t('foundation.blocks.concrete')}
          value={wall.concrete}
          onCommit={(v) => save({ concrete: v.trim() })}
        />
        <OptionalNumberField
          label={t('foundation.blocks.stage')}
          integer
          min={1}
          value={wall.stage}
          placeholder={t('foundation.unset')}
          onCommit={(stage) => save({ stage })}
        />
        <OptionalNumberField
          label={t('foundation.field.rebarKgPerM')}
          min={0.01}
          value={wall.rebarKgPerM}
          placeholder={t('foundation.unset')}
          testId="block-rebar"
          onCommit={(rebarKgPerM) => save({ rebarKgPerM })}
        />
      </div>
      {target && (
        <p data-testid="block-target-rows">
          {t('foundation.blocks.fits', { n: target.rows, mm: fmt(target.leftMm) })}{' '}
          {target.rows > 0 && target.rows !== wall.rows && (
            <Action small data-testid="block-use-rows" onClick={() => save({ rows: target.rows })}>
              {t('foundation.blocks.useRows', { n: target.rows })}
            </Action>
          )}
        </p>
      )}
      <Disclosure
        reveal={false}
        testId="block-row-stages"
        summary={t('foundation.blocks.rowStages', { n: wall.rowStages.length })}
      >
        <EditTable<FormBlockWall['rowStages'][number]>
          testId="block-row-stage"
          columns={(['from', 'to', 'stage'] as const).map((key) => ({
            key,
            label: t(`foundation.blocks.rowStage.${key}`),
          }))}
          rows={wall.rowStages}
          addLabel={t('foundation.blocks.rowStage.add')}
          onChange={(rowStages) => save({ rowStages })}
        />
      </Disclosure>
      {ids.length === 1 && (
        <Disclosure
          reveal={false}
          testId="block-fixes"
          summary={t('foundation.blocks.fixes', { n: wall.fillFixes.length })}
        >
          <p className="hint">{t('foundation.blocks.fixHint')}</p>
          <EditTable<FormBlockWall['fillFixes'][number]>
            testId="block-fix"
            columns={[
              { key: 'litres', label: t('foundation.blocks.fix.litres') },
              { key: 'note', label: t('foundation.blocks.fix.note'), text: true },
            ]}
            rows={wall.fillFixes}
            addLabel={t('foundation.blocks.fix.add')}
            onChange={(fillFixes) => save({ fillFixes })}
          />
        </Disclosure>
      )}
      {ids.length === 1 && (
        <Disclosure
          reveal={false}
          testId="block-openings"
          summary={t('foundation.blocks.openings', { n: wall.openings.length })}
        >
          <p className="hint">{t('foundation.blocks.openingHint')}</p>
          <EditTable<BlockOpening>
            testId="block-opening"
            columns={[
              { key: 'name', label: t('foundation.blocks.opening.name'), text: true },
              ...(['fromMm', 'toMm', 'bottomMm', 'topMm'] as const).map((key) => ({
                key,
                label: t(`foundation.blocks.opening.${key}`),
              })),
            ]}
            rows={wall.openings}
            addLabel={t('foundation.blocks.opening.add')}
            onChange={(openings) => save({ openings })}
          />
        </Disclosure>
      )}
      <Action small kind="danger" data-testid="block-remove" onClick={onRemove}>
        {t('foundation.blocks.remove', { n: ids.length })}
      </Action>
    </div>
  );
}

/** Řez: pas, zakládací vrstva, řady a spodek desky s výškami nad ±0. */
function Section({ value: x }: { value: BlockWallResult }) {
  const { t } = useTranslation();
  const { shape, rows, type, slabGapMm } = x;
  const { sides, baseMm, topMm } = shape!;
  const left = sides?.left ?? 0;
  const stripW = sides ? sides.left + type.widthMm + sides.right : 0;
  const slab = slabGapMm === null ? null : topMm + slabGapMm;
  const below = Math.max(120, (topMm - baseMm) * 0.25);
  const z1 = Math.max(topMm, slab === null ? topMm : slab + 80);
  const x0 = Math.min(0, -left);
  const width = Math.max(stripW - left, type.widthMm) - x0;
  const k = Math.min(150 / width, 190 / (z1 - baseMm + below));
  const X = (v: number) => (v - x0) * k;
  const Y = (z: number) => (z1 - z) * k;
  // popisky výšek se nesmí překrýt
  const labels = [
    { z: baseMm, text: fmt(baseMm) },
    { z: topMm, text: fmt(topMm) },
    ...(slab !== null && Math.abs(slab - topMm) > 0.5
      ? [{ z: slab, text: t('foundation.blocks.slabAt', { mm: fmt(slab) }) }]
      : []),
  ].sort((a, b) => b.z - a.z);
  let last = -Infinity;
  const placed = labels.map((v) => ({ ...v, y: (last = Math.max(Y(v.z) + 3, last + 11)) }));
  const w = width * k;
  return (
    <svg
      viewBox={`-34 -16 ${w + 130} ${(z1 - baseMm + below) * k + 32}`}
      className="block-section"
      role="img"
      aria-label={t('foundation.blocks.section')}
      data-testid="block-section"
    >
      {sides && (
        <rect
          x={X(-left)}
          y={Y(baseMm)}
          width={stripW * k}
          height={below * k}
          fill="#d3dbe0"
          stroke="#556e82"
        />
      )}
      {slab !== null && (
        <path d={`M${-10} ${Y(slab)}H${w + 10}`} stroke="#55788d" strokeDasharray="6 3" />
      )}
      {type.beddingMm > 0 && (
        <rect
          x={X(0)}
          y={Y(shape!.firstMm)}
          width={type.widthMm * k}
          height={type.beddingMm * k}
          fill="#8f959c"
        />
      )}
      {rows.map((r, i) => (
        <g key={i}>
          <rect
            x={X(0)}
            y={Y(r.z1)}
            width={type.widthMm * k}
            height={(r.z1 - r.z0) * k}
            fill="#f0dcc8"
            stroke="#7a4a21"
          />
          {rows.length <= 12 && (
            <text
              x={X(type.widthMm / 2)}
              y={Y((r.z0 + r.z1) / 2) + 3}
              textAnchor="middle"
              fontSize="9"
            >
              {i + 1}
            </text>
          )}
        </g>
      ))}
      {placed.map((v) => (
        <g key={v.text}>
          <path d={`M${w + 2} ${Y(v.z)}L${w + 14} ${v.y - 3}`} stroke="#33465d" fill="none" />
          <text x={w + 17} y={v.y} fontSize="9">
            {v.text}
          </text>
        </g>
      ))}
      <text x={X(type.widthMm / 2)} y={Y(topMm) - 5} textAnchor="middle" fontSize="9">
        {fmt(type.widthMm)}
      </text>
      {sides && (
        <>
          <text x={X(-left / 2)} y={Y(baseMm) - 3} textAnchor="middle" fontSize="8">
            {fmt(sides.left)}
          </text>
          <text
            x={X(type.widthMm + sides.right / 2)}
            y={Y(baseMm) - 3}
            textAnchor="middle"
            fontSize="8"
          >
            {fmt(sides.right)}
          </text>
        </>
      )}
    </svg>
  );
}

/** Typy z jiné stavby uložené v prohlížeči. Převezme se kopie, zdroj se nezmění. */
function TakeType() {
  const { t } = useTranslation();
  const { dispatch, project } = useProjectStore();
  const [cards, setCards] = useState<ProjectCard[] | null>(null);
  const [found, setFound] = useState<FormBlockType[] | null>(null);
  return (
    <details
      data-testid="block-type-take"
      onToggle={(e) => {
        if (e.currentTarget.open && !cards)
          void listProjects()
            .then((list) => setCards(list.filter((x) => x.projectId !== project.id)))
            .catch(() => setCards([]));
      }}
    >
      <summary>{t('foundation.blocks.take.title')}</summary>
      {cards && !cards.length && <p>{t('foundation.blocks.take.noProject')}</p>}
      {cards && cards.length > 0 && (
        <SelectField
          label={t('foundation.blocks.take.project')}
          value=""
          testId="block-type-take-project"
          options={[
            ['', t('foundation.unset')],
            ...cards.map((x): [string, string] => [x.key, x.name]),
          ]}
          onChange={(key) =>
            void projectOf(key)
              .then((p) => setFound(p?.foundation?.blockTypes ?? []))
              .catch(() => setFound([]))
          }
        />
      )}
      {found && !found.length && <p>{t('foundation.blocks.take.noType')}</p>}
      {found?.map(({ id, ...x }) => (
        <p key={id}>
          {x.name} {x.maker}{' '}
          <Action
            small
            data-testid="block-type-take-one"
            onClick={() => dispatch(saveBlockType(x))}
          >
            {t('foundation.blocks.take.take')}
          </Action>
        </p>
      ))}
    </details>
  );
}

const NEW = ['name', 'lengthMm', 'heightMm', 'widthMm'] as const;
/** Typy tvárnic podle podkladu výrobce. */
function Types({ types, used }: { types: FormBlockType[]; used: Set<Id> }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [d, set] = useState<Partial<Record<(typeof NEW)[number], string>>>({});
  const num = (k: (typeof NEW)[number]) => toNumber(d[k]?.trim() || 'x');
  const name = d.name?.trim() ?? '';
  const ready = !!name && num('lengthMm') > 0 && num('heightMm') > 0 && num('widthMm') > 0;
  return (
    <Disclosure
      reveal={!types.length}
      testId="block-types"
      summary={t('foundation.blocks.types', { n: types.length })}
    >
      {types.map((x) => (
        <Type key={x.id} value={x} used={used.has(x.id)} />
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          dispatch(
            saveBlockType({
              name,
              heightMm: num('heightMm'),
              widthMm: num('widthMm'),
              pieces: [{ ...NO_PIECE, lengthMm: num('lengthMm') }],
            }),
          );
          set({});
        }}
      >
        {NEW.map((k) => (
          <label key={k}>
            {t(`foundation.blocks.field.${k}`)}
            <input
              value={d[k] ?? ''}
              {...(k !== 'name' && { inputMode: 'decimal' as const })}
              data-testid={`block-type-${k}`}
              onChange={(e) => set({ ...d, [k]: e.target.value })}
            />
          </label>
        ))}
        <button disabled={!ready} data-testid="block-type-add">
          {t('foundation.blocks.saveType')}
        </button>
      </form>
      <TakeType />
    </Disclosure>
  );
}

const NO_PIECE = {
  kind: 'normal' as const,
  code: '',
  cavities: null,
  groovesL: null,
  fill: null,
  perPallet: null,
  stock: 0,
};
const JOINTS = ['bedJointMm', 'headJointMm', 'beddingMm'] as const;
type Method = (typeof BLOCK_FILL_METHODS)[number];
const perArea = (m: Method) => m === 'lPerM2' || m === 'm3PerM2';

function Type({ value: x, used }: { value: FormBlockType; used: boolean }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const save = (c: Partial<Omit<FormBlockType, 'id'>>) =>
    dispatch(saveBlockType({ id: x.id, ...c }));
  const savePiece = (i: number, c: Partial<FormBlockPiece>) =>
    save({ pieces: x.pieces.map((v, k) => (k === i ? { ...v, ...c } : v)) });
  const missing = BLOCK_PIECE_KINDS.filter(
    (k) => k === 'special' || !x.pieces.some((v) => v.kind === k),
  );
  const method = x.fill?.method;
  const normals = x.pieces.filter((v) => v.kind === 'normal').length;
  return (
    <details data-testid="block-type">
      <summary>
        {x.name} ·{' '}
        {t('foundation.blocks.size', {
          l: fmt(x.pieces.find((v) => v.kind === 'normal')!.lengthMm, 1),
          h: fmt(x.heightMm, 1),
          w: fmt(x.widthMm, 1),
        })}
      </summary>
      <div className="heat-fields">
        {(['name', 'maker', 'code'] as const).map((k) => (
          <TextField
            key={k}
            label={t(`foundation.blocks.field.${k}`)}
            value={x[k]}
            onCommit={(v) => (v.trim() || k !== 'name') && save({ [k]: v.trim() })}
          />
        ))}
        {(['heightMm', 'widthMm'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.blocks.field.${k}`)}
            min={1}
            value={x[k]}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        {JOINTS.map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.blocks.field.${k}`)}
            min={0}
            value={x[k]}
            testId={`block-type-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        <OptionalNumberField
          label={t('foundation.blocks.field.maxPourMm')}
          min={1}
          value={x.maxPourMm}
          placeholder={t('foundation.unset')}
          testId="block-max-pour"
          onCommit={(maxPourMm) => save({ maxPourMm })}
        />
        <SelectField
          label={t('foundation.blocks.fill.method')}
          value={method ?? ''}
          options={[
            ['', t('foundation.unset')],
            ...BLOCK_FILL_METHODS.map((k): [string, string] => [
              k,
              t(`foundation.blocks.fill.${k}`),
            ]),
          ]}
          onChange={(v) =>
            // číslo v jiné jednotce by znamenalo něco jiného, proto se s metodou maže
            save({
              fill: v
                ? {
                    method: v as Method,
                    perM2: null,
                    note: x.fill?.note ?? '',
                    cuts: [],
                    byLength: false,
                  }
                : null,
              pieces: x.pieces.map((y) => ({ ...y, fill: null })),
            })
          }
          testId="block-fill"
        />
        {x.fill && perArea(x.fill.method) && (
          <OptionalNumberField
            label={t(`foundation.blocks.fill.unit.${x.fill.method}`)}
            min={0.0001}
            value={x.fill.perM2}
            placeholder={t('foundation.unset')}
            onCommit={(perM2) => save({ fill: { ...x.fill!, perM2 } })}
          />
        )}
        {x.fill && (
          <TextField
            label={t('foundation.blocks.fill.note')}
            value={x.fill.note}
            onCommit={(v) => save({ fill: { ...x.fill!, note: v.trim() } })}
          />
        )}
        <TextField
          label={t('foundation.blocks.field.source')}
          value={x.source}
          onCommit={(v) => save({ source: v.trim() })}
        />
        <label>
          {t('foundation.blocks.field.date')}
          <input type="date" value={x.date} onChange={(e) => save({ date: e.target.value })} />
        </label>
      </div>
      {x.fill && !perArea(x.fill.method) && (
        <>
          <h5>{t('foundation.blocks.fill.cuts')}</h5>
          <EditTable<{ lengthMm: number; fill: number }>
            testId="block-cut-fill"
            columns={[
              { key: 'lengthMm', label: t('foundation.blocks.field.lengthMm') },
              {
                key: 'fill',
                label: t(
                  x.fill.method === 'm3PerPiece'
                    ? 'foundation.blocks.fill.unit.m3PerPiece'
                    : 'foundation.blocks.fill.unit.lPerPiece',
                ),
              },
            ]}
            rows={x.fill.cuts}
            addLabel={t('foundation.blocks.fill.cutAdd')}
            onChange={(cuts) => save({ fill: { ...x.fill!, cuts } })}
          />
          <label className="foundation-check">
            <input
              type="checkbox"
              data-testid="block-fill-ratio"
              checked={x.fill.byLength}
              onChange={(e) => save({ fill: { ...x.fill!, byLength: e.target.checked } })}
            />
            {t('foundation.blocks.fill.byLength')}
          </label>
        </>
      )}
      <h5>{t('foundation.blocks.lay.rules')}</h5>
      <LayingFields value={x.laying} save={(laying) => save({ laying })} />
      <h5>{t('foundation.blocks.pieces')}</h5>
      {x.pieces.map((v, i) => (
        <fieldset key={i} data-testid="block-piece">
          <legend>{t(`foundation.blocks.kind.${v.kind}`)}</legend>
          <div className="heat-fields">
            <TextField
              label={t('foundation.blocks.field.code')}
              value={v.code}
              onCommit={(code) => savePiece(i, { code: code.trim() })}
            />
            <NumberField
              label={t('foundation.blocks.field.lengthMm')}
              min={1}
              value={v.lengthMm}
              onCommit={(lengthMm) => savePiece(i, { lengthMm })}
            />
            {method && !perArea(method) && (
              <OptionalNumberField
                label={t(`foundation.blocks.fill.unit.${method}`)}
                min={method === 'cavity' ? 0 : 0.0001}
                value={method === 'cavity' ? v.groovesL : v.fill}
                placeholder={t('foundation.unset')}
                testId="block-piece-fill"
                onCommit={(n) => savePiece(i, method === 'cavity' ? { groovesL: n } : { fill: n })}
              />
            )}
          </div>
          <div className="heat-fields">
            <OptionalNumberField
              label={t('foundation.blocks.field.perPallet')}
              integer
              min={1}
              value={v.perPallet}
              placeholder={t('foundation.unset')}
              testId="block-pallet"
              onCommit={(perPallet) => savePiece(i, { perPallet })}
            />
            <NumberField
              label={t('foundation.blocks.field.stock')}
              integer
              min={0}
              value={v.stock}
              testId="block-stock"
              onCommit={(stock) => savePiece(i, { stock })}
            />
          </div>
          <Disclosure
            reveal={false}
            testId="block-cavities"
            summary={t('foundation.blocks.cavities', { n: v.cavities?.length ?? 0 })}
          >
            <EditTable<NonNullable<FormBlockPiece['cavities']>[number]>
              testId="block-cavity"
              columns={(['atMm', 'lengthMm', 'widthMm'] as const).map((key) => ({
                key,
                label: t(`foundation.blocks.cavity.${key}`),
              }))}
              rows={v.cavities ?? []}
              addLabel={t('foundation.blocks.cavity.add')}
              onChange={(rows) => savePiece(i, { cavities: rows.length ? rows : null })}
            />
          </Disclosure>
          {(v.kind !== 'normal' || normals > 1) && (
            <Action
              small
              kind="danger"
              onClick={() => save({ pieces: x.pieces.filter((_, k) => k !== i) })}
            >
              {t('foundation.blocks.removePiece')}
            </Action>
          )}
        </fieldset>
      ))}
      <div className="foundation-picks">
        {missing.map((kind) => (
          <Action
            key={kind}
            small
            onClick={() =>
              save({
                pieces: [...x.pieces, { ...NO_PIECE, kind, lengthMm: x.pieces[0]!.lengthMm }],
              })
            }
          >
            {t('foundation.blocks.addPiece', {
              kind: t(`foundation.blocks.kind.${kind}`).toLocaleLowerCase('cs'),
            })}
          </Action>
        ))}
        <Action
          small
          data-testid="block-type-copy"
          onClick={() => {
            dispatch(
              saveBlockType({
                ...x,
                id: undefined,
                name: t('foundation.blocks.copyName', { name: x.name }),
              }),
            );
          }}
        >
          {t('foundation.blocks.copy')}
        </Action>
        {!used && (
          <Action small kind="danger" onClick={() => dispatch(removeBlockType({ id: x.id }))}>
            {t('foundation.blocks.removeType')}
          </Action>
        )}
      </div>
    </details>
  );
}
