import {
  type Id,
  PIPE_END_STATES,
  type PipeEndState,
  type PipeFamily,
  type PipeProduct,
  isPipeStick,
} from '@ed/core';
import { pipePrices } from '@ed/electrical';
import {
  type PipeAssembly,
  type PipeFill,
  type PipePartInput,
  type PipeTurn,
  addPipeParts,
  gapTo,
  markPipeEnd,
  pipeAssemblies,
  pipeLocalEnds,
  pipeMateAt,
  pipeOwnEnd,
  pipeTargetPoint,
  proposePipeFill,
} from '@ed/geometry';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { PipeTargetPicker } from './PipeTarget';
import { NumberField, OptionalNumberField, SelectField } from './fields';
import { type PipeCurrent, type PipePick, type PipeView, endName, endOf, nextOn } from './pipeView';

const fmt = (n: number, digits = 0) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const GROUPS = {
  pipe: ['pipe', 'drain'],
  elbow: ['elbow'],
  branch: ['branch', 'double'],
  reducer: ['reducer', 'adapter'],
  coupling: ['coupling', 'sleeve'],
  other: ['access', 'passage', 'cap', 'chamber', 'suction', 'fan', 'outlet', 'other'],
} as const satisfies Record<string, readonly PipeFamily[]>;
type Group = keyof typeof GROUPS;
const round = (v: number | null) => v && Math.round(v * 100) / 100;
const omit = <T extends object, K extends keyof T>(x: T, ...keys: K[]) =>
  Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k as K))) as Omit<T, K>;
const TURNS: PipeTurn[] = ['left', 'right', 'up', 'down'];
/** Natáčet má smysl díl, který mění směr nebo má výšku konce jinde. */
const turns = (x: PipeProduct) =>
  (['elbow', 'branch', 'double', 'chamber', 'other'].includes(x.family) && x.ends.length > 1) ||
  !!x.dims.offsetMm;

/** Skládání od aktivního „+“: rodina, výrobek, natočení, náhled a teprve potom vložení. */
export function PipeBuild({
  now,
  view,
  setView,
  pick,
}: {
  now: PipeCurrent & { a: PipeAssembly };
  view: PipeView;
  setView: (v: PipeView) => void;
  pick: PipePick;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [group, setGroup] = useState<Group>('pipe');
  const { a, on, preview } = now;
  const locked = a.run.locked;
  const level = p.floors[a.run.floorId]!.elevationMm;
  const mate = pipeMateAt(a, on, level);
  const products = (p.pipework?.products ?? []).filter((x) => x.uses.includes(a.run.use));
  const own = products.filter((x) => (GROUPS[group] as readonly string[]).includes(x.family));
  const fits = (x: PipeProduct) => !!mate && pipeOwnEnd(x, mate.spec, a.run.from) !== null;
  const finished = a.parts.length > 0 && !on;
  const [first] = view.draft ?? [];
  const upright = !!mate && Math.hypot(mate.dir[0], mate.dir[1]) < 1e-6;
  const chosen = products.find((x) => x.id === first?.productId);
  const edit = (x: Partial<PipePartInput>) =>
    setView({ ...view, draft: view.draft!.map((v) => ({ ...v, ...x })) });
  const added = preview && 'added' in preview ? preview.added : [];
  const last = added.at(-1);
  const e = on && endOf(a, on);
  /** Co zbývá do cíle od aktivního konce, s náhledem od konce posledního nového dílu. */
  const goal = view.goal && pipeTargetPoint(p, a.run.floorId, view.goal, pipeAssemblies(p));
  const tip = last ? last.ends.find((x) => !x.mate && x.index !== last.part.own) : mate;
  const gap = goal && tip ? gapTo(tip.at, tip.dir, [goal.x, goal.y, goal.z ?? tip.at[2]]) : null;
  const insert = (parts: PipePartInput[]) => {
    const before = new Set(a.parts.map((x) => x.part.id));
    dispatch(addPipeParts({ runId: a.run.id, on, parts }));
    const next = useProjectStore.getState();
    if (!next.commandError)
      setView({
        ...view,
        ...{ draft: null, partId: null, spot: null },
        on: nextOn(next.project, a.run.id, before),
      });
  };
  if (locked) return <p className="hint">{t('pipework.build.locked')}</p>;
  return (
    <div data-testid="pipe-build">
      <h5>{t('pipework.build.title')}</h5>
      {(a.ends.length > 1 || finished) && (
        <SelectField
          label={t('pipework.build.from')}
          value={on ? `${on.partId}/${on.end}` : ''}
          testId="pipe-on"
          options={[
            ...(on ? [] : [['', t('pipework.insert.pick')] as [string, string]]),
            ...a.ends.map((x): [string, string] => [
              `${x.partId}/${x.end}`,
              [
                endName(a, x, t),
                endOf(a, x)?.mark && t(`pipework.stateOf.${a.run.use}.${endOf(a, x)!.mark!.state}`),
              ]
                .filter(Boolean)
                .join(' · '),
            ]),
          ]}
          onChange={(v) => {
            const [partId, end] = v.split('/');
            setView({ ...view, on: { partId: partId as Id, end: Number(end) }, draft: null });
          }}
        />
      )}
      {finished ? (
        <p>{t('pipework.build.closed')}</p>
      ) : (
        mate && (
          <p data-testid="pipe-tip">
            {on ? endName(a, on, t) : t('pipework.build.start')}
            {' · '}
            {mate.spec
              ? [
                  p.pipework?.profiles.find((x) => x.id === mate.spec!.profileId)?.name,
                  t(`pipework.joint.${mate.spec.joint}`),
                ].join(' · ')
              : t('pipework.build.anyEnd')}
            {' · '}
            {e?.invertMm != null
              ? t('pipework.build.invert', { z: fmt(e.invertMm, 1) })
              : t('pipework.build.axis', { z: fmt(mate.at[2], 1) })}
          </p>
        )
      )}
      {!finished && (
        <>
          <div
            className="foundation-picks pipe-groups"
            role="group"
            aria-label={t('pipework.build.family')}
          >
            {(Object.keys(GROUPS) as Group[]).map((k) => (
              <Action
                key={k}
                small
                aria-pressed={k === group}
                data-testid={`pipe-group-${k}`}
                onClick={() => setGroup(k)}
              >
                {t(`pipework.group.${k}`)}
              </Action>
            ))}
          </div>
          {!own.length && <p className="hint">{t('pipework.build.noProducts')}</p>}
          <ul className="foundation-runs">
            {own.map((x) => {
              const ok = fits(x);
              return (
                <li key={x.id}>
                  <button
                    type="button"
                    aria-pressed={x === chosen}
                    aria-disabled={!ok}
                    data-testid="pipe-card"
                    onClick={() =>
                      ok &&
                      setView({
                        ...view,
                        ...{ partId: null, spot: null },
                        draft:
                          x === chosen
                            ? null
                            : [{ productId: x.id, ...(turns(x) && { side: 'left' as const }) }],
                      })
                    }
                  >
                    <b>{x.name}</b>
                    <small>{ok ? cardFacts(x, t).join(' · ') : t('pipework.build.misfit')}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {chosen && view.draft && first && (
        <fieldset data-testid="pipe-draft">
          <legend>{chosen.name}</legend>
          {turns(chosen) && (
            <>
              <div className="foundation-picks" role="group" aria-label={t('pipework.turn.title')}>
                {TURNS.map((k) => (
                  <Action
                    key={k}
                    small
                    aria-pressed={first.side === k}
                    data-testid={`pipe-turn-${k}`}
                    onClick={() => {
                      const { risePct, ...rest } = omit(first, 'rollDeg');
                      const keep = k === 'left' || k === 'right';
                      setView({
                        ...view,
                        draft: [{ ...rest, side: k, ...(keep && risePct != null && { risePct }) }],
                      });
                    }}
                  >
                    {t(
                      `pipework.turn.${upright && k === 'up' ? 'ahead' : upright && k === 'down' ? 'back' : k}`,
                    )}
                  </Action>
                ))}
              </div>
              <div className="heat-fields">
                {!upright && (first.side === 'left' || first.side === 'right') && (
                  <OptionalNumberField
                    label={t('pipework.turn.rise')}
                    value={first.risePct ?? null}
                    testId="pipe-rise"
                    placeholder={t('pipework.turn.level')}
                    onCommit={(risePct) => edit({ risePct })}
                  />
                )}
                <OptionalNumberField
                  label={t('pipework.turn.roll')}
                  value={first.rollDeg ?? round(last?.part.rollDeg ?? null)}
                  testId="pipe-roll"
                  onCommit={(rollDeg) => {
                    if (rollDeg === null) return;
                    setView({ ...view, draft: [{ ...omit(first, 'side', 'risePct'), rollDeg }] });
                  }}
                />
              </div>
            </>
          )}
          {isPipeStick(chosen.family) && (
            <div className="heat-fields">
              <NumberField
                label={t('pipework.build.count')}
                min={1}
                max={100}
                value={view.draft.length}
                testId="pipe-count"
                onCommit={(n) =>
                  setView({
                    ...view,
                    draft: Array.from({ length: Math.round(n) }, () => ({ ...first })),
                  })
                }
              />
              <NumberField
                label={t('pipework.build.trim')}
                min={0}
                value={first.trimMm ?? 0}
                testId="pipe-trim"
                onCommit={(trimMm) => edit({ trimMm })}
              />
            </div>
          )}
          {preview && 'error' in preview && (
            <p role="alert" data-testid="pipe-preview-error">
              {preview.error}
            </p>
          )}
          {last && (
            <p data-testid="pipe-preview" role="status">
              {[
                t('pipework.build.gain', {
                  mm: fmt(
                    added.reduce((n, x) => n + x.gainMm, 0),
                    1,
                  ),
                }),
                last.slopePct !== null && t('pipework.build.slope', { pct: fmt(last.slopePct, 2) }),
                tip && 'invertMm' in tip && tip.invertMm !== null
                  ? t('pipework.build.newInvert', { z: fmt(tip.invertMm, 1) })
                  : tip && t('pipework.build.newAxis', { z: fmt(tip.at[2], 1) }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <div className="foundation-picks">
            <Action
              small
              kind="primary"
              data-testid="pipe-add"
              {...(!last && { reason: t('pipework.build.cannot') })}
              onClick={() => insert(view.draft!)}
            >
              {t('pipework.build.add')}
            </Action>
            <Action small kind="quiet" onClick={() => setView({ ...view, draft: null })}>
              {t('pipework.cancel')}
            </Action>
          </div>
        </fieldset>
      )}
      {!finished && (
        <Fill
          key={on ? `${on.partId}/${on.end}` : 'start'}
          now={now}
          view={view}
          setView={setView}
          pick={pick}
          gap={gap}
          insert={insert}
        />
      )}
      {on && !view.draft && <EndState now={now} pick={pick} on={on} />}
    </div>
  );
}

function cardFacts(x: PipeProduct, t: TFunction) {
  const { dims } = x;
  return [
    dims.lengthMm !== null &&
      t(`pipework.build.${dims.lengthKind === 'laid' ? 'laidIs' : 'lengthIs'}`, {
        mm: fmt(dims.lengthMm, 1),
      }),
    dims.angleDeg !== null && `${fmt(dims.angleDeg, 1)}°`,
    pipeLocalEnds(x).gaps.length > 0 && t('pipework.catalog.incomplete'),
    x.maker,
    x.code,
  ].filter((v): v is string => !!v);
}

/** Doplnění přesné délky k cíli: varianty z výrobků v katalogu projektu. */
function Fill({
  now,
  view,
  setView,
  pick,
  gap,
  insert,
}: {
  now: PipeCurrent & { a: PipeAssembly };
  view: PipeView;
  setView: (v: PipeView) => void;
  pick: PipePick;
  gap: ReturnType<typeof gapTo> | null;
  insert: (parts: PipePartInput[]) => void;
}) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const { a, on } = now;
  const [asked, setAsked] = useState(false);
  const { goal } = view;
  const found: PipeFill | null = useMemo(
    () =>
      asked && goal
        ? proposePipeFill(p, { runId: a.run.id, on, target: goal }, pipePrices(p))
        : null,
    [asked, goal, p, a.run.id, on],
  );
  const name = (id: Id) => p.pipework!.products.find((x) => x.id === id)?.name ?? '';
  return (
    <details open={!!goal}>
      <summary data-testid="pipe-fill">{t('pipework.fill.title')}</summary>
      <PipeTargetPicker
        a={a}
        value={goal}
        label={t('pipework.fill.target')}
        name="goal"
        pick={pick}
        onChange={(v) => {
          setAsked(false);
          setView({ ...view, goal: v });
        }}
      />
      {gap && (
        <p data-testid="pipe-gap">
          {t('pipework.fill.gap', {
            along: fmt(gap.alongMm, 1),
            side: fmt(gap.sideMm, 1),
            up: fmt(gap.upMm, 1),
          })}
        </p>
      )}
      {goal && (
        <Action small data-testid="pipe-propose" onClick={() => setAsked(true)}>
          {t('pipework.fill.propose')}
        </Action>
      )}
      {found?.reason && (
        <p role="alert" data-testid="pipe-fill-reason">
          {t(`pipework.fill.reason.${found.reason}`)}
        </p>
      )}
      {found?.plans.map((x) => (
        <fieldset key={x.goal} data-testid="pipe-plan">
          <legend>{t(`pipework.fill.goal.${x.goal}`)}</legend>
          <p>
            {[
              t('pipework.fill.joints', { n: x.joints }),
              t('pipework.fill.cuts', { n: x.cuts }),
              t('pipework.fill.bought', { m: fmt(x.boughtMm / 1000, 2) }),
              t('pipework.fill.rest', { mm: fmt(x.restMm, 1) }),
              x.priceCzk === null
                ? t('pipework.fill.noPrice')
                : t('pipework.fill.price', { czk: fmt(x.priceCzk) }),
            ].join(' · ')}
          </p>
          <ol>
            {x.parts.map((v, i) => (
              <li key={i}>
                {name(v.productId)}
                {v.plainMm
                  ? ` · ${t('pipework.part.plainIs', { mm: fmt(v.plainMm, 1) })}`
                  : v.trimMm
                    ? ` · ${t('pipework.part.trimIs', { mm: fmt(v.trimMm, 1) })}`
                    : ''}
              </li>
            ))}
          </ol>
          <div className="foundation-picks">
            <Action
              small
              data-testid="pipe-plan-show"
              aria-pressed={view.draft === x.parts}
              onClick={() => setView({ ...view, draft: view.draft === x.parts ? null : x.parts })}
            >
              {t('pipework.fill.show')}
            </Action>
            <Action
              small
              kind="primary"
              data-testid="pipe-plan-use"
              onClick={() => insert(x.parts)}
            >
              {t('pipework.fill.use')}
            </Action>
          </div>
        </fieldset>
      ))}
    </details>
  );
}

/** Co bude s volným koncem, když se od něj dál neskládá. */
function EndState({
  now,
  on,
  pick,
}: {
  now: PipeCurrent & { a: PipeAssembly };
  on: { partId: Id; end: number };
  pick: PipePick;
}) {
  const { t } = useTranslation();
  const { dispatch } = useProjectStore();
  const mark = endOf(now.a, on)?.mark ?? null;
  const states = PIPE_END_STATES.filter((k) => k !== 'outlet' || now.a.run.from === 'inlet');
  return (
    <details open={!!mark}>
      <summary data-testid="pipe-end-state">{t('pipework.state.title')}</summary>
      <SelectField
        label={t('pipework.state.what')}
        value={mark?.state ?? ''}
        testId="pipe-end-kind"
        options={[
          ['', t('pipework.build.openEnd')],
          ...states.map((k): [string, string] => [k, t(`pipework.stateOf.${now.a.run.use}.${k}`)]),
        ]}
        onChange={(v) =>
          dispatch(
            markPipeEnd({
              ...on,
              state: (v || null) as PipeEndState | null,
              target: mark?.target ?? null,
              profileId: mark?.profileId ?? null,
            }),
          )
        }
      />
      {mark && mark.state !== 'closed' && (
        <PipeTargetPicker
          a={now.a}
          value={mark.target}
          label={t('pipework.state.target')}
          name="mark"
          pick={pick}
          onChange={(target) => dispatch(markPipeEnd({ ...on, ...mark, target }))}
        />
      )}
    </details>
  );
}
