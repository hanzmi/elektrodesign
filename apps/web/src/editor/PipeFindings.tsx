import { type Id, isPipeStick, savePipeRules } from '@ed/core';
import {
  type PipeAssembly,
  type PipeBill,
  type PipeClash,
  type V3,
  pipeBill,
  pipeStockBalance,
  savePipePassage,
} from '@ed/geometry';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField } from './fields';

const fmt = (n: number, digits = 1) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
export type PipeJump = (x: { partId: Id | null; end: number | null; at: V3 }) => void;

/** Nálezy ve spojích a spádu a střety v prostoru; klepnutí ukáže místo a řekne, co dál. */
export function PipeFindings({
  a,
  clashes,
  bill,
  jump,
}: {
  a: PipeAssembly;
  clashes: PipeClash[];
  bill: PipeBill;
  jump: PipeJump;
}) {
  const { t } = useTranslation();
  const markOf = (id: Id | null) => a.parts.find((x) => x.part.id === id)?.mark ?? a.mark;
  if (!a.parts.length) return null;
  const open = a.issues.length + bill.issues.length + clashes.filter((x) => !x.passage).length;
  return (
    <div data-testid="pipe-findings">
      <h5>{open ? t('pipework.findings', { n: open }) : t('pipework.noFindings')}</h5>
      <ul className="foundation-runs">
        {a.issues.map((x, i) => (
          <li key={i}>
            <button type="button" data-testid="pipe-issue" onClick={() => jump(x)}>
              <b>
                {markOf(x.partId)} ·{' '}
                {t(`pipework.issue.${x.code}`, {
                  value: fmt(x.value ?? 0, 2),
                  limit: fmt(x.limit ?? 0, 2),
                })}
              </b>
              <small>
                {x.gap && x.code === 'target'
                  ? t('pipework.fill.gap', {
                      along: fmt(x.gap.alongMm),
                      side: fmt(x.gap.sideMm),
                      up: fmt(x.gap.upMm),
                    })
                  : t(`pipework.next.${x.code}`)}
              </small>
            </button>
          </li>
        ))}
        {bill.issues.map((x, i) => {
          const part = a.parts.find((v) => v.part.id === x.partId);
          return (
            <li key={`b${i}`}>
              <button
                type="button"
                data-testid="pipe-issue"
                onClick={() => part && jump({ partId: x.partId, end: null, at: part.ends[0]!.at })}
              >
                <b>
                  {x.mark} · {t(`pipework.bill.issue.${x.code}`)}
                </b>
              </button>
            </li>
          );
        })}
        {clashes.map((x, i) => (
          <li key={`c${i}`}>
            <button
              type="button"
              data-testid="pipe-clash"
              onClick={() => jump({ partId: x.partId, end: null, at: x.at })}
            >
              <b>
                {x.mark} · {t(`pipework.clash.${x.kind}`, { name: x.other })}
              </b>
              <small>{clashFacts(x, t).join(' · ')}</small>
            </button>
            {a.run.use === 'sewage' && (x.kind === 'strip' || x.kind === 'slab') && (
              <PassageForm x={x} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
function clashFacts(x: PipeClash, t: TFunction) {
  return [
    t('pipework.clash.height', { z: fmt(x.at[2], 0) }),
    x.overlapMm !== null && t('pipework.clash.overlap', { mm: fmt(x.overlapMm) }),
    x.steel && t('pipework.clash.steel'),
    x.kind === 'slab' && t(x.opening ? 'pipework.clash.opening' : 'pipework.clash.noOpening'),
    x.passage
      ? t(x.passage.done ? 'pipework.clash.done' : 'pipework.clash.planned', {
          solution: x.passage.solution,
        })
      : (x.kind === 'strip' || x.kind === 'slab') && t('pipework.clash.unsolved'),
  ].filter((v): v is string => !!v);
}

/**
 * Řešení prostupu píše uživatel podle projektu; aplikace otvor ani pouzdro sama nepřidá.
 * detailed = i utěsnění a návaznost na izolaci, u odvětrání podloží.
 */
export function PassageForm({ x, detailed = false }: { x: PipeClash; detailed?: boolean }) {
  const { t } = useTranslation();
  const { dispatch } = useProjectStore();
  const now = x.passage;
  const [text, setText] = useState(now?.solution ?? '');
  const [seal, setSeal] = useState(now?.seal ?? '');
  const [barrier, setBarrier] = useState(now?.barrier ?? '');
  const where = {
    partId: x.partId,
    kind: x.kind as 'strip' | 'slab',
    stripId: x.kind === 'strip' ? x.stripId : null,
  };
  const inputs = [
    ['solution', t('pipework.passage.solution'), text, setText],
    ...(detailed ? ([['seal', t('radon.passages.seal'), seal, setSeal]] as const) : []),
    ...(detailed && x.kind === 'slab'
      ? ([['barrier', t('radon.passages.barrier'), barrier, setBarrier]] as const)
      : []),
  ] as const;
  return (
    <Disclosure reveal={false} testId="pipe-passage" summary={t('pipework.passage.title')}>
      {inputs.map(([k, label, value, set]) => (
        <label key={k}>
          {label}
          <input
            value={value}
            data-testid={k === 'solution' ? 'pipe-passage-text' : `pipe-passage-${k}`}
            onChange={(e) => set(e.target.value)}
          />
        </label>
      ))}
      <div className="foundation-picks">
        <Action
          small
          data-testid="pipe-passage-save"
          {...(!text.trim() && { reason: t('pipework.passage.missing') })}
          onClick={() =>
            dispatch(
              savePipePassage({
                ...{ ...where, solution: text.trim(), done: !!now?.done },
                ...(detailed && { seal: seal.trim(), barrier: barrier.trim() }),
              }),
            )
          }
        >
          {t('pipework.passage.save')}
        </Action>
        {now && (
          <Action
            small
            kind="quiet"
            onClick={() => dispatch(savePipePassage({ ...where, solution: null }))}
          >
            {t('pipework.passage.clear')}
          </Action>
        )}
      </div>
      {now && (
        <label className="foundation-check">
          <input
            type="checkbox"
            checked={now.done}
            onChange={(e) =>
              dispatch(
                savePipePassage({ ...where, solution: now.solution, done: e.target.checked }),
              )
            }
          />
          {t('pipework.passage.done')}
        </label>
      )}
    </Disclosure>
  );
}

/** Nářez trubek, zbytky a nákup skutečných kusů. */
export function PipeCuts({ a, bill: local }: { a: PipeAssembly; bill: PipeBill }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { cut, stock } = p.pipework!;
  const [whole, setWhole] = useState(false);
  const bill = useMemo(() => (whole ? pipeBill(p) : local), [whole, p, local]);
  const sticks = p.pipework!.products.filter((x) => isPipeStick(x.family));
  const [productId, setProduct] = useState('');
  const [count, setCount] = useState<number | null>(1);
  const [length, setLength] = useState<number | null>(null);
  if (!a.parts.length) return null;
  return (
    <Disclosure
      reveal={false}
      testId="pipe-cuts"
      summary={t('pipework.bill.title', { n: bill.cuts.filter((x) => x.cuts > 0).length })}
    >
      <label>
        <input
          type="checkbox"
          data-testid="pipe-buy-project"
          checked={whole}
          onChange={(e) => setWhole(e.target.checked)}
        />
        {t('pipework.bill.project')}
      </label>
      <p>{t(whole ? 'pipework.bill.combined' : 'pipework.bill.single')}</p>
      <p>
        {t('pipework.bill.lengths', {
          axis: fmt(bill.lengths.axisMm / 1000, 2),
          fitted: fmt(bill.lengths.fittedMm / 1000, 2),
          bought: fmt(bill.lengths.boughtMm / 1000, 2),
        })}
      </p>
      <table className="ui-table" data-testid="pipe-buy">
        <thead>
          <tr>
            <th>{t('pipework.bill.count')}</th>
            <th>{t('pipework.bill.order')}</th>
            <th>{t('pipework.bill.product')}</th>
            <th>{t('pipework.bill.where')}</th>
          </tr>
        </thead>
        <tbody>
          {bill.rows.map((x) => (
            <tr key={x.product.id}>
              <td>{x.count}</td>
              <td>
                {x.orderedCount}
                {x.surplusCount > 0 && (
                  <small> {t('pipework.bill.surplus', { n: x.surplusCount })}</small>
                )}
              </td>
              <td>
                {[x.product.name, x.product.maker, x.product.code].filter(Boolean).join(' · ')}
                {x.packs && (
                  <small>
                    {' '}
                    {t('pipework.bill.packs', { n: x.packs.count, size: x.packs.size })}
                  </small>
                )}
              </td>
              <td>{x.parts.map((v) => v.mark).join(', ')}</td>
            </tr>
          ))}
          {bill.seals.map((x) => (
            <tr key={x.profileId}>
              <td>{x.count}</td>
              <td>{x.count}</td>
              <td>{t('foundation.assembly.seal', { name: x.name })}</td>
              <td>{x.parts.map((v) => v.mark).join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {bill.skipped.map((x) => (
        <p key={x.partId} data-testid="pipe-skipped">
          {t(`pipework.bill.skipped.${x.why}`, { mark: x.mark })}
        </p>
      ))}
      {bill.cuts.length > 0 && (
        <ol data-testid="pipe-cut-list">
          {bill.cuts.map((x) => (
            <li key={x.key}>
              {x.product.name}
              {x.source === 'stock' && ` ${t('foundation.assembly.fromStock')}`}
              {': '}
              {x.uses.map((u) => `${u.mark} ${fmt(u.lengthMm)} mm`).join(' + ')}
              {x.leftMm !== null &&
                ` · ${t(x.waste ? 'pipework.bill.waste' : 'pipework.bill.left', { mm: fmt(x.leftMm) })}`}
            </li>
          ))}
        </ol>
      )}
      <div className="heat-fields">
        <NumberField
          label={t('pipework.rules.kerfMm')}
          min={0}
          value={cut.kerfMm}
          onCommit={(kerfMm) => dispatch(savePipeRules({ kerfMm }))}
        />
        {(['minPieceMm', 'minRestMm'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            above={0}
            label={t(`pipework.rules.${k}`)}
            value={cut[k]}
            placeholder={t('foundation.unset')}
            onCommit={(v) => dispatch(savePipeRules({ [k]: v }))}
          />
        ))}
      </div>
      <label className="foundation-check">
        <input
          type="checkbox"
          checked={cut.reuse}
          onChange={(e) => dispatch(savePipeRules({ reuse: e.target.checked }))}
        />
        {t('pipework.rules.reuse')}
      </label>
      <h5>{t('pipework.stock.title')}</h5>
      <ul>
        {pipeStockBalance(p).map((x) => (
          <li key={x.id}>
            {t('pipework.stock.row', {
              n: x.count,
              name: sticks.find((v) => v.id === x.productId)?.name,
              mm: fmt(x.lengthMm),
            })}{' '}
            <span data-testid="pipe-stock-balance">
              {t('pipework.stock.balance', { used: x.assigned, free: x.available })}
            </span>{' '}
            {x.belowMinimum && t('pipework.stock.short')}
            <Action
              small
              disabled={x.assigned > 0}
              onClick={() => dispatch(savePipeRules({ stock: stock.filter((v) => v.id !== x.id) }))}
            >
              {t('pipework.stock.remove')}
            </Action>
          </li>
        ))}
      </ul>
      <div className="heat-fields">
        <SelectField
          testId="pipe-stock-product"
          label={t('pipework.stock.product')}
          value={productId}
          options={[
            ['', t('pipework.insert.pick')],
            ...sticks.map((x): [string, string] => [x.id, x.name]),
          ]}
          onChange={setProduct}
        />
        <OptionalNumberField
          live
          testId="pipe-stock-length"
          label={t('pipework.stock.length')}
          above={0}
          value={length}
          onCommit={setLength}
        />
        <OptionalNumberField
          live
          testId="pipe-stock-count"
          label={t('pipework.stock.count')}
          value={count}
          min={1}
          max={10000}
          integer
          onCommit={setCount}
        />
      </div>
      <Action
        small
        data-testid="pipe-stock-add"
        {...((!productId || !length || !count) && { reason: t('pipework.stock.missing') })}
        onClick={() => {
          dispatch(
            savePipeRules({
              stock: [...stock, { productId: productId as Id, lengthMm: length!, count: count! }],
            }),
          );
          setLength(null);
          setCount(1);
        }}
      >
        {t('pipework.stock.add')}
      </Action>
    </Disclosure>
  );
}
