import {
  BLOCK_CUT_RULES,
  type BlockFixed,
  type FormBlockType,
  type FormBlockWall,
  type Id,
  saveBlockWalls,
} from '@ed/core';
import { type BlockLayout, type LaidBlock, type LayingIssue, blockFill } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { type BlockView, pieceFill, usePieceLabel } from './FoundationBlocksMap';
import { FoundationFill } from './FoundationFill';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number, digits = 0) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
interface Props {
  layout: BlockLayout;
  view: BlockView;
  setView: (v: BlockView) => void;
  wallName: (id: Id) => string;
}
/** Výšky řad zdola nahoru. */
export const courseLevels = (layout: BlockLayout) =>
  [...new Set(layout.pieces.map((x) => Math.round(x.z0)))].sort((a, b) => a - b);

/** Kladečský plán: řady, pohled na běh, úprava kusu a nálezy. */
export function FoundationLaying({ layout, view, setView, wallName }: Props) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { blockTypes, blockWalls } = p.foundation!;
  const levels = courseLevels(layout);
  const at = view.z === null ? -1 : levels.indexOf(view.z);
  const show = (z: number | null) => setView({ ...view, z, piece: null, mark: null });
  const piece = layout.pieces.find((x) => x.id === view.piece);
  const line = layout.lines.find((x) =>
    piece ? x.id === piece.lineId : x.wallIds.some((id) => view.ids.includes(id)),
  );
  const typeName = (id: Id) => blockTypes.find((x) => x.id === id)?.name ?? '';
  const pick = (x: LaidBlock) =>
    setView({ ...view, ids: [x.wallId], z: Math.round(x.z0), piece: x.id, mark: null });
  const top = levels.map((z) => layout.pieces.find((x) => Math.round(x.z0) === z)!.z1);
  const issueText = (x: LayingIssue) =>
    t(`foundation.blocks.lay.issue.${x.code}`, {
      mm: fmt(x.mm ?? 0, 1),
      need: fmt(x.needMm ?? 0, 1),
      row: x.row,
      context: x.code === 'bond' && x.needMm === undefined ? 'same' : '',
    });
  const cuts = layout.products.reduce((s, x) => s + x.cuts, 0);
  return (
    <div data-testid="block-laying">
      <h5>{t('foundation.blocks.lay.title')}</h5>
      {layout.missing.map((x) => (
        <p key={x.typeId} className="hint" data-testid="lay-missing">
          {t('foundation.blocks.lay.missing', {
            name: typeName(x.typeId),
            fields: x.fields.map((k) => t(`foundation.blocks.lay.need.${k}`)).join(', '),
          })}
        </p>
      ))}
      <p data-testid="lay-total">
        {t('foundation.blocks.lay.total', {
          laid: layout.pieces.length,
          cuts,
          bought: layout.products.reduce((s, x) => s + x.bought, 0),
        })}
      </p>
      <table className="ui-table" data-testid="lay-products">
        <thead>
          <tr>
            {(['product', 'full', 'cuts', 'bought'] as const).map((k) => (
              <th key={k}>{t(`foundation.blocks.lay.col.${k}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {layout.products.map((x, i) => (
            <tr key={i}>
              <td>
                {typeName(x.typeId)}
                {x.kind !== 'normal' && ` · ${t(`foundation.blocks.kind.${x.kind}`)}`}{' '}
                {x.code || `${fmt(x.lengthMm)} mm`}
              </td>
              <td>{fmt(x.full)}</td>
              <td>{fmt(x.cuts)}</td>
              <td>{fmt(x.bought)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <FoundationFill fill={blockFill(p)} view={view} setView={setView} wallName={wallName} />
      <h5>{t('foundation.blocks.lay.byRow')}</h5>
      <div className="foundation-picks">
        <Action
          small
          data-testid="lay-prev"
          disabled={at < 0}
          onClick={() => show(at > 0 ? levels[at - 1]! : null)}
        >
          ◀ {t('foundation.blocks.lay.prev')}
        </Action>
        <Action
          small
          data-testid="lay-next"
          disabled={at >= levels.length - 1}
          onClick={() => show(levels[at + 1]!)}
        >
          {t('foundation.blocks.lay.next')} ▶
        </Action>
        {at >= 0 && (
          <Action small onClick={() => show(null)}>
            {t('foundation.blocks.lay.close')}
          </Action>
        )}
      </div>
      <p data-testid="lay-course">
        {at < 0
          ? t('foundation.blocks.lay.pickCourse')
          : t('foundation.blocks.lay.course', {
              n: at + 1,
              of: levels.length,
              from: fmt(levels[at]!),
              to: fmt(top[at]!),
            })}
      </p>
      {at > 0 && (
        <label className="foundation-check">
          <input
            type="checkbox"
            checked={view.below}
            onChange={(e) => setView({ ...view, below: e.target.checked })}
          />
          {t('foundation.blocks.lay.below')}
        </label>
      )}
      {line ? (
        <Elevation layout={layout} lineId={line.id} view={view} onPick={pick} />
      ) : (
        <p className="hint">{t('foundation.blocks.lay.pickLine')}</p>
      )}
      {piece && (
        <Piece
          key={piece.id}
          value={piece}
          layout={layout}
          wall={blockWalls.find((x) => x.id === piece.wallId)!}
          type={blockTypes.find((x) => x.id === piece.typeId)!}
          onChanged={() => setView({ ...view, piece: null })}
        />
      )}
      {layout.issues.length > 0 && (
        <details open={layout.issues.length <= 8}>
          <summary data-testid="lay-issues-title">
            {t('foundation.blocks.lay.issues', { n: layout.issues.length })}
          </summary>
          <ul data-testid="lay-issues">
            {layout.issues.slice(0, 60).map((x, i) => (
              <li key={i}>
                ⚠ {issueText(x)}{' '}
                <Action
                  small
                  onClick={() => {
                    const same = layout.pieces.find(
                      (v) => v.wallId === x.wallId && v.row === x.row,
                    );
                    setView({
                      ...view,
                      ids: [x.wallId],
                      z: same ? Math.round(same.z0) : view.z,
                      piece: null,
                      mark: x.at,
                    });
                  }}
                >
                  {t('foundation.fix.show')}
                </Action>
              </li>
            ))}
          </ul>
          {layout.issues.length > 60 && (
            <p className="hint">
              {t('foundation.blocks.lay.more', { n: layout.issues.length - 60 })}
            </p>
          )}
        </details>
      )}
    </div>
  );
}

/** Pohled na běh od začátku kladení; všechny řady nad sebou. */
function Elevation({
  layout,
  lineId,
  view,
  onPick,
}: {
  layout: BlockLayout;
  lineId: Id;
  view: BlockView;
  onPick: (x: LaidBlock) => void;
}) {
  const { t } = useTranslation();
  const label = usePieceLabel();
  const own = layout.pieces.filter((x) => x.lineId === lineId);
  if (!own.length) return null;
  const k = 0.1;
  const only = view.only && new Set(view.only);
  const x0 = Math.min(0, ...own.map((x) => x.x0));
  const x1 = Math.max(...own.map((x) => x.x1));
  const [z0, z1] = [Math.min(...own.map((x) => x.z0)), Math.max(...own.map((x) => x.z1))];
  const [w, h] = [(x1 - x0) * k + 32, (z1 - z0) * k + 26];
  return (
    <figure className="block-elevation" data-testid="block-elevation">
      <figcaption>{t('foundation.blocks.lay.elevation')}</figcaption>
      <div>
        <svg
          width={w}
          height={h}
          viewBox={`-24 -4 ${w} ${h}`}
          role="img"
          aria-label={t('foundation.blocks.lay.elevation')}
        >
          {own.map((x) => {
            const on = x.id === view.piece;
            const text = label(x);
            return (
              <g
                key={x.id}
                onClick={() => onPick(x)}
                data-testid="elevation-block"
                {...(only && !only.has(x.id) && { opacity: 0.25 })}
              >
                <rect
                  x={(x.x0 - x0) * k}
                  y={(z1 - x.z1) * k}
                  width={x.lengthMm * k}
                  height={(x.z1 - x.z0) * k}
                  fill={on ? '#f0793c' : pieceFill(x)}
                  stroke={x.fixed ? '#1672c5' : x.detail ? '#c62020' : '#7a4a21'}
                  strokeWidth={on || x.fixed || x.detail ? 2 : 1}
                >
                  <title>{fmt(x.lengthMm, 1)} mm</title>
                </rect>
                {text && x.lengthMm * k > text.length * 6 && (
                  <text
                    x={((x.x0 + x.x1) / 2 - x0) * k}
                    y={(z1 - (x.z0 + x.z1) / 2) * k + 3}
                    textAnchor="middle"
                    fontSize="10"
                    pointerEvents="none"
                  >
                    {text}
                  </text>
                )}
              </g>
            );
          })}
          {[...new Map(own.map((x) => [x.course, x])).values()].map((x) => (
            <text
              key={x.course}
              x={-6}
              y={(z1 - (x.z0 + x.z1) / 2) * k + 3}
              textAnchor="end"
              fontSize="10"
            >
              {x.course + 1}
            </text>
          ))}
          <path
            d={`M0 ${(z1 - z0) * k + 12}h28m-6 -4l6 4l-6 4`}
            stroke="#00675c"
            strokeWidth="2"
            fill="none"
          />
        </svg>
      </div>
    </figure>
  );
}

/** Vybraný kus: odkud je, kde leží a ruční úprava. */
function Piece({
  value: x,
  layout,
  wall,
  type,
  onChanged,
}: {
  value: LaidBlock;
  layout: BlockLayout;
  wall: FormBlockWall;
  type: FormBlockType;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const near = (f: BlockFixed) => f.row === x.row && Math.abs(f.atMm - x.atMm) < 1;
  const own: BlockFixed = {
    ...{ row: x.row, atMm: x.atMm, lengthMm: x.lengthMm, kind: x.kind, code: x.code },
    ...(x.turned && { turned: true }),
  };
  const save = (fixed: BlockFixed[]) => {
    dispatch(saveBlockWalls({ ids: [wall.id], fixed }));
    onChanged();
  };
  const change = (c: Partial<BlockFixed>) =>
    save([...wall.fixed.filter((f) => !near(f)), { ...own, ...c }]);
  const row = layout.pieces.filter((v) => v.wallId === wall.id && v.row === x.row);
  const locked = row.every((v) => v.fixed);
  const source = layout.sources.find((s) => s.n === x.source);
  const partner = source?.pieces.find((id) => id !== x.id);
  const other = layout.pieces.find((v) => v.id === partner);
  const start = wall.starts.find((s) => s.row === x.row);
  return (
    <div className="foundation-run" data-testid="laid-detail">
      <h5>
        {t(`foundation.blocks.kind.${x.kind}`)} {x.code} · {fmt(x.lengthMm, 1)} mm
      </h5>
      <p>
        {t('foundation.blocks.lay.where', {
          row: x.row,
          at: fmt(x.atMm, 1),
          from: fmt(x.z0),
          to: fmt(x.z1),
        })}
        {source &&
          ' ' +
            t('foundation.blocks.lay.source', {
              n: source.n,
              left: fmt(source.leftMm, 1),
              context: other ? 'shared' : '',
              mm: fmt(other?.lengthMm ?? 0, 1),
              row: other?.row,
            })}
        {x.turned && ` ${t('foundation.blocks.lay.turned')}`}
        {x.detail && ` ${t('foundation.blocks.lay.detail')}`}
      </p>
      <div className="heat-fields">
        <SelectField
          label={t('foundation.blocks.lay.piece')}
          value={`${x.kind}|${x.code}`}
          options={type.pieces.map((v) => [
            `${v.kind}|${v.code}`,
            `${t(`foundation.blocks.kind.${v.kind}`)} ${v.code} ${fmt(v.lengthMm)} mm`,
          ])}
          onChange={(v) => {
            const next = type.pieces.find((y) => `${y.kind}|${y.code}` === v);
            if (next) change({ kind: next.kind, code: next.code, lengthMm: next.lengthMm });
          }}
          testId="laid-kind"
        />
        <NumberField
          label={t('foundation.blocks.lay.length')}
          min={1}
          value={x.lengthMm}
          testId="laid-length"
          onCommit={(lengthMm) => change({ lengthMm })}
        />
        <NumberField
          label={t('foundation.blocks.lay.at')}
          value={x.atMm}
          testId="laid-at"
          onCommit={(atMm) => change({ atMm })}
        />
        <OptionalNumberField
          label={t('foundation.blocks.lay.first', { n: x.row })}
          min={1}
          value={start?.lengthMm ?? null}
          placeholder={t('foundation.blocks.lay.auto')}
          testId="laid-first"
          onCommit={(lengthMm) => {
            const rest = wall.starts.filter((s) => s.row !== x.row);
            dispatch(
              saveBlockWalls({
                ids: [wall.id],
                starts: lengthMm === null ? rest : [...rest, { row: x.row, lengthMm }],
              }),
            );
            onChanged();
          }}
        />
      </div>
      <div className="foundation-picks">
        <Action
          small
          data-testid="laid-lock"
          onClick={() => save(x.fixed ? wall.fixed.filter((f) => !near(f)) : [...wall.fixed, own])}
        >
          {t(x.fixed ? 'foundation.blocks.lay.unlock' : 'foundation.blocks.lay.lock')}
        </Action>
        <Action
          small
          aria-pressed={x.turned}
          data-testid="laid-turn"
          onClick={() => change({ turned: !x.turned })}
        >
          {t('foundation.blocks.lay.turn')}
        </Action>
        <Action
          small
          data-testid="laid-lock-row"
          onClick={() => {
            const rest = wall.fixed.filter((f) => f.row !== x.row);
            save(
              locked
                ? rest
                : [
                    ...rest,
                    ...row.map((v) => ({
                      row: v.row,
                      atMm: v.atMm,
                      lengthMm: v.lengthMm,
                      kind: v.kind,
                      code: v.code,
                      ...(v.turned && { turned: true }),
                    })),
                  ],
            );
          }}
        >
          {t(locked ? 'foundation.blocks.lay.unlockRow' : 'foundation.blocks.lay.lockRow')}
        </Action>
      </div>
    </div>
  );
}

/** Pravidla kladení u typu tvárnice. */
export function LayingFields({
  value,
  save,
}: {
  value: FormBlockType['laying'];
  save: (v: FormBlockType['laying']) => void;
}) {
  const { t } = useTranslation();
  const set = (c: Partial<FormBlockType['laying']>) => save({ ...value, ...c });
  return (
    <div className="heat-fields">
      <SelectField
        label={t('foundation.blocks.lay.cuts')}
        value={value.cuts ?? ''}
        options={[
          ['', t('foundation.unset')],
          ...BLOCK_CUT_RULES.map((k): [string, string] => [
            k,
            t(`foundation.blocks.lay.rule.${k}`),
          ]),
        ]}
        onChange={(v) => set({ cuts: (v || null) as FormBlockType['laying']['cuts'] })}
        testId="lay-cuts"
      />
      {value.cuts === 'marked' && (
        <TextField
          label={t('foundation.blocks.lay.cutAt')}
          value={value.cutAtMm.map((v) => fmt(v, 1)).join('; ')}
          testId="lay-cut-at"
          onCommit={(v) => {
            const list = v
              .split(';')
              .map((x) => toNumber(x.trim() || 'x'))
              .filter((x) => x > 0);
            set({ cutAtMm: [...new Set(list)].sort((a, b) => a - b) });
          }}
        />
      )}
      {value.cuts !== 'none' && (
        <>
          <OptionalNumberField
            label={t('foundation.blocks.lay.minCut')}
            min={1}
            value={value.minCutMm}
            placeholder={t('foundation.unset')}
            testId="lay-min-cut"
            onCommit={(minCutMm) => set({ minCutMm })}
          />
          <OptionalNumberField
            label={t('foundation.blocks.lay.kerf')}
            min={0}
            value={value.kerfMm}
            placeholder={t('foundation.unset')}
            testId="lay-kerf"
            onCommit={(kerfMm) => set({ kerfMm })}
          />
        </>
      )}
      <OptionalNumberField
        label={t('foundation.blocks.lay.bond')}
        min={1}
        value={value.bondMm}
        placeholder={t('foundation.unset')}
        testId="lay-bond"
        onCommit={(bondMm) => set({ bondMm })}
      />
    </div>
  );
}
