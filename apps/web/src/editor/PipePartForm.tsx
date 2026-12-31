import { type Id, isPipeStick } from '@ed/core';
import {
  type PipeAssembly,
  type PipeTurn,
  type PlacedPipe,
  insertPipePart,
  pipeOwnEnd,
  removePipePart,
  setPipePart,
} from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import type { PipeView } from './pipeView';

const fmt = (n: number, digits = 1) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const TURNS: PipeTurn[] = ['left', 'right', 'up', 'down'];

/** Vybraný díl: skutečné rozměry a výšky, výměna výrobku, natočení, řez, zámek a odebrání. */
export function PipePartForm({
  a,
  x,
  view,
  setView,
}: {
  a: PipeAssembly;
  x: PlacedPipe;
  view: PipeView;
  setView: (v: PipeView) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { part, product } = x;
  const { id } = part;
  const stick = isPipeStick(product.family);
  const swaps = p.pipework!.products.filter(
    (v) =>
      v.id === product.id ||
      (v.uses.includes(a.run.use) &&
        v.family === product.family &&
        v.ends.length === product.ends.length),
  );
  const locked = part.locked || a.run.locked;
  const from = x.ends[part.own]!;
  const facts = [
    x.lengthMm !== null && t('pipework.part.length', { mm: fmt(x.lengthMm) }),
    t('pipework.build.gain', { mm: fmt(x.gainMm) }),
    from.insertMm !== null && t('pipework.part.insertion', { mm: fmt(from.insertMm) }),
    x.slopePct !== null && t('pipework.build.slope', { pct: fmt(x.slopePct, 2) }),
    x.fallMm !== null && t('pipework.part.fall', { mm: fmt(x.fallMm) }),
  ].filter((v): v is string => !!v);
  const remove = (rest: 'all' | 'join') => {
    dispatch(removePipePart({ id, rest }));
    if (!useProjectStore.getState().commandError) setView({ ...view, partId: null, spot: null });
  };
  return (
    <fieldset data-testid="pipe-part-form">
      <legend>
        {x.mark} · {product.name}
      </legend>
      <p>{facts.join(' · ')}</p>
      <ul>
        {x.ends.map((e) => (
          <li key={e.index}>
            {[
              t('pipework.part.end', { n: e.index + 1 }),
              t(`pipework.joint.${e.spec.joint}`),
              e.profile?.name,
              e.invertMm !== null
                ? t('pipework.build.invert', { z: fmt(e.invertMm) })
                : t('pipework.build.axis', { z: fmt(e.at[2]) }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </li>
        ))}
      </ul>
      <label className="foundation-check">
        <input
          type="checkbox"
          checked={part.locked}
          disabled={a.run.locked}
          data-testid="pipe-lock"
          onChange={(e) => dispatch(setPipePart({ id, locked: e.target.checked }))}
        />
        {t('pipework.part.locked')}
      </label>
      {!locked && (
        <>
          <div className="heat-fields">
            {swaps.length > 1 && (
              <SelectField
                label={t('pipework.part.product')}
                value={product.id}
                testId="pipe-swap"
                options={swaps.map((v) => [v.id, v.name])}
                onChange={(v) => dispatch(setPipePart({ id, productId: v as Id }))}
              />
            )}
            {!stick && (
              <NumberField
                label={t('pipework.turn.roll')}
                value={part.rollDeg}
                testId="pipe-part-roll"
                onCommit={(rollDeg) => dispatch(setPipePart({ id, rollDeg }))}
              />
            )}
            {stick && part.plainMm === null && (
              <NumberField
                label={t('pipework.build.trim')}
                min={0}
                value={part.trimMm}
                testId="pipe-part-trim"
                onCommit={(trimMm) => dispatch(setPipePart({ id, trimMm }))}
              />
            )}
            {stick && part.plainMm !== null && (
              <NumberField
                label={t('pipework.part.plain')}
                above={0}
                value={part.plainMm}
                onCommit={(plainMm) => dispatch(setPipePart({ id, plainMm }))}
              />
            )}
            <TextField
              label={t('pipework.part.note')}
              value={part.note}
              onCommit={(note) => dispatch(setPipePart({ id, note: note.trim() }))}
            />
          </div>
          {!stick && product.ends.length > 1 && (
            <div className="foundation-picks" role="group" aria-label={t('pipework.turn.title')}>
              {TURNS.map((side) => (
                <Action key={side} small onClick={() => dispatch(setPipePart({ id, side }))}>
                  {t(`pipework.turn.${side}`)}
                </Action>
              ))}
            </div>
          )}
          {stick && part.plainMm === null && <Insert a={a} x={x} />}
          <div className="foundation-picks">
            <Action small data-testid="pipe-remove-join" onClick={() => remove('join')}>
              {t('pipework.part.removeJoin')}
            </Action>
            <Action small kind="danger" data-testid="pipe-remove" onClick={() => remove('all')}>
              {t('pipework.part.removeAll')}
            </Action>
          </div>
        </>
      )}
    </fieldset>
  );
}

/** Tvarovka doprostřed trubky; co je za ní, zůstane přesně na místě. */
function Insert({ a, x }: { a: PipeAssembly; x: PlacedPipe }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const all = p.pipework!.products.filter((v) => v.uses.includes(a.run.use));
  const exit = x.ends.find((e) => e.index !== x.part.own)!;
  const fits = all.filter(
    (v) =>
      !isPipeStick(v.family) &&
      v.family !== 'elbow' &&
      v.ends.length > 1 &&
      pipeOwnEnd(v, exit.spec, a.run.from) !== null,
  );
  const couplings = all.filter((v) => v.family === 'coupling');
  const [productId, setProduct] = useState('');
  const [atMm, setAt] = useState<number | null>(null);
  const [side, setSide] = useState<PipeTurn>('left');
  const [risePct, setRise] = useState<number | null>(null);
  const [rest, setRest] = useState('new');
  if (!fits.length) return null;
  return (
    <Disclosure reveal={false} testId="pipe-insert" summary={t('pipework.insert.title')}>
      <div className="heat-fields">
        <SelectField
          label={t('pipework.insert.what')}
          value={productId}
          testId="pipe-insert-product"
          options={[
            ['', t('pipework.insert.pick')],
            ...fits.map((v): [string, string] => [v.id, v.name]),
          ]}
          onChange={setProduct}
        />
        <OptionalNumberField
          label={t('pipework.insert.at')}
          min={0}
          value={atMm}
          testId="pipe-insert-at"
          onCommit={setAt}
        />
        <SelectField
          label={t('pipework.turn.title')}
          value={side}
          options={TURNS.map((k) => [k, t(`pipework.turn.${k}`)])}
          onChange={(v) => setSide(v as PipeTurn)}
        />
        <OptionalNumberField
          label={t('pipework.turn.rise')}
          value={risePct}
          placeholder={t('pipework.turn.level')}
          onCommit={setRise}
        />
        <SelectField
          label={t('pipework.insert.rest')}
          value={rest}
          testId="pipe-insert-rest"
          options={[
            ['new', t('pipework.insert.restNew')],
            ...couplings.map((v): [string, string] => [
              v.id,
              t('pipework.insert.restOffcut', { name: v.name }),
            ]),
          ]}
          onChange={setRest}
        />
      </div>
      <Action
        small
        kind="primary"
        data-testid="pipe-insert-use"
        {...((!productId || atMm === null) && { reason: t('pipework.insert.missing') })}
        onClick={() =>
          dispatch(
            insertPipePart({
              ...{ partId: x.part.id, productId: productId as Id, atMm: atMm! },
              ...(all.find((v) => v.id === productId)!.ends.length > 2 && { side, risePct }),
              ...(rest === 'new'
                ? { rest: 'new' as const }
                : { rest: 'offcut' as const, couplingId: rest as Id }),
            }),
          )
        }
      >
        {t('pipework.insert.use')}
      </Action>
    </Disclosure>
  );
}
