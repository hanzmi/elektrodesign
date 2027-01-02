import {
  type Id,
  PIPE_END_STATES,
  type PipeEndState,
  type PipeFamily,
  type PipeProduct,
  type Project,
  isPipeStick,
} from '@ed/core';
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
  pipeChoices,
  pipeTargetPoint,
} from '@ed/geometry';
import type { TFunction } from 'i18next';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type PipeFillAsk, startPipeFill } from '../compute/pipe-fill';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { PipeTargetPicker } from './PipeTarget';
import { NumberField, OptionalNumberField, SelectField } from './fields';
import { type PipeCurrent, type PipePick, type PipeView, endName, endOf, nextOn } from './pipeView';

const signed = (n: number, digits = 0) =>
  n.toLocaleString('cs-CZ', { maximumFractionDigits: digits, signDisplay: 'exceptZero' });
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
  const [search, setSearch] = useState('');
  const [maker, setMaker] = useState('');
  const [profileId, setProfile] = useState('');
  const [compatibleOnly, setCompatible] = useState(false);
  const makers = [...new Set(products.map((x) => x.maker).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'cs'),
  );
  const profiles = (p.pipework?.profiles ?? []).filter((f) =>
    products.some((x) => x.ends.some((e) => e.profileId === f.id)),
  );
  const choices = useMemo(
    () => pipeChoices(p, a, on, { search, maker, profileId, compatibleOnly }),
    [p, a, on, search, maker, profileId, compatibleOnly],
  );
  const inGroup = (k: Group) =>
    choices.filter(({ product: x }) => (GROUPS[k] as readonly string[]).includes(x.family));
  // Při hledání nabídnout první neprázdnou rodinu, i když byla aktivní jiná.
  const visibleGroup =
    search.trim() && !inGroup(group).length
      ? ((Object.keys(GROUPS) as Group[]).find((k) => inGroup(k).length) ?? group)
      : group;
  const own = inGroup(visibleGroup);
  const filtered = !!(search || maker || profileId || compatibleOnly);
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
          {products.length > 0 && (
            <div className="pipe-search">
              <input
                type="search"
                maxLength={160}
                data-testid="pipe-search"
                aria-label="Hledat díl"
                placeholder="Název, kód, DN, délka…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {makers.length > 0 && (
                <select
                  aria-label="Výrobce dílu"
                  value={maker}
                  onChange={(e) => setMaker(e.target.value)}
                >
                  <option value="">Všichni výrobci</option>
                  {makers.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              )}
              {profiles.length > 1 && (
                <select
                  aria-label="Profil dílu"
                  value={profileId}
                  onChange={(e) => setProfile(e.target.value)}
                >
                  <option value="">Všechny profily</option>
                  {profiles.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={compatibleOnly}
                  onChange={(e) => setCompatible(e.target.checked)}
                />
                Jen připojitelné
              </label>
              {filtered && (
                <Action
                  small
                  onClick={() => {
                    setSearch('');
                    setMaker('');
                    setProfile('');
                    setCompatible(false);
                  }}
                >
                  Zrušit filtry
                </Action>
              )}
            </div>
          )}
          <div
            className="foundation-picks pipe-groups"
            role="group"
            aria-label={t('pipework.build.family')}
          >
            {(Object.keys(GROUPS) as Group[]).map((k) => (
              <Action
                key={k}
                small
                aria-pressed={k === visibleGroup}
                disabled={!!search.trim() && !inGroup(k).length}
                data-testid={`pipe-group-${k}`}
                onClick={() => setGroup(k)}
              >
                {t(`pipework.group.${k}`)} · {inGroup(k).length}
              </Action>
            ))}
          </div>
          {!own.length && (
            <p className="hint">
              {filtered
                ? 'Ve vybrané skupině žádný díl neodpovídá filtru.'
                : t('pipework.build.noProducts')}
            </p>
          )}
          <ul className="foundation-runs">
            {own.map(({ product: x, reason, profiles }) => {
              const ok = !reason;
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
                    <PipeIcon product={x} />
                    <b>{x.name}</b>
                    <small>{[...new Set(profiles)].join(' / ')}</small>
                    <small>{cardFacts(x, t).join(' · ')}</small>
                    {!ok && (
                      <small>
                        {reason === 'joint'
                          ? 'Chybí protilehlý typ konce'
                          : reason === 'profile'
                            ? 'Nesouhlasí profil spoje'
                            : t('pipework.build.misfit')}
                      </small>
                    )}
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
          key={a.run.id + (on ? `${on.partId}/${on.end}` : 'start')}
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

function PipeIcon({ product }: { product: PipeProduct }) {
  const { family: f, dims } = product;
  const branch = f === 'branch' || f === 'double';
  const angle = ((dims.angleDeg ?? 45) * Math.PI) / 180;
  const dx = 14 * Math.cos(angle),
    dy = 14 * Math.sin(angle);
  return (
    <svg
      className="pipe-icon"
      viewBox="0 0 48 40"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="7"
    >
      {f === 'reducer' || f === 'adapter' ? (
        <path d="M4 13H17L30 17H44V23H30L17 27H4Z" strokeWidth="2" fill="currentColor" />
      ) : f === 'elbow' ? (
        <path d={`M3 29H23L${23 + dx} ${29 - dy}`} />
      ) : (
        <>
          <path d="M4 20H44" />
          {branch && <path d={`M20 20l${dx} ${-dy}`} />}
          {f === 'double' && <path d={`M20 20l${dx} ${dy}`} />}
        </>
      )}
      {product.ends[0]?.joint === 'socket' && (
        <path d={f === 'elbow' ? 'M6 22v14' : 'M6 13v14'} strokeWidth="4" />
      )}
      {f !== 'elbow' && product.ends[1]?.joint === 'socket' && (
        <path d="M42 13v14" strokeWidth="4" />
      )}
    </svg>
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
  const [allowed, setAllowed] = useState<Id[] | null>(null);
  const items = p.pipework!.products.filter(
    (x) =>
      x.uses.includes(a.run.use) &&
      (isPipeStick(x.family) || ['elbow', 'coupling', 'sleeve'].includes(x.family)),
  );
  const selected = items.filter((x) => !allowed || allowed.includes(x.id));
  const select = (ids: Id[] | null) => {
    setAllowed(ids);
    setAsked(false);
    if (found?.plans.some((plan) => view.draft === plan.parts)) setView({ ...view, draft: null });
  };
  // výsledek patří jen zadání, ze kterého vznikl; po změně projektu se hledá znovu
  const [result, setResult] = useState<{
    p: Project;
    ask: string;
    fill?: PipeFill;
    error?: string;
  } | null>(null);
  const ask =
    asked && goal
      ? JSON.stringify({
          ...{ runId: a.run.id, on, target: goal },
          ...(allowed && { productIds: allowed }),
        })
      : null;
  const fresh = !!result && result.p === p && result.ask === ask;
  const found = (fresh && result.fill) || null;
  const busy = ask !== null && !fresh;
  useEffect(() => {
    if (ask === null) return;
    return startPipeFill(
      p,
      JSON.parse(ask) as PipeFillAsk,
      (fill) => setResult({ p, ask, fill }),
      (error) => setResult({ p, ask, error }),
    );
  }, [ask, p]);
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
          setView({ ...view, goal: v, draft: null });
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
      <details>
        <summary data-testid="pipe-allowed">
          {t('pipework.fill.allowed', { n: selected.length, total: items.length })}
        </summary>
        <div className="foundation-picks">
          <Action small onClick={() => select(null)}>
            {t('pipework.fill.all')}
          </Action>
          <Action small onClick={() => select([])}>
            {t('pipework.fill.none')}
          </Action>
        </div>
        <div style={{ maxHeight: 220, overflowY: 'auto' }}>
          {items.map((x) => (
            <label key={x.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={selected.includes(x)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...selected.map((v) => v.id), x.id]
                      : selected.filter((v) => v !== x).map((v) => v.id),
                  )
                }
              />
              {[x.name, ...cardFacts(x, t)].filter(Boolean).join(' · ')}
            </label>
          ))}
        </div>
      </details>
      {!selected.length && <p>{t('pipework.fill.empty')}</p>}
      {goal && (
        <Action
          small
          disabled={!selected.length}
          data-testid="pipe-propose"
          onClick={() => setAsked(true)}
        >
          {t('pipework.fill.propose')}
        </Action>
      )}
      {busy && (
        <p role="status">
          {t('pipework.fill.busy')}{' '}
          <Action small data-testid="pipe-fill-stop" onClick={() => setAsked(false)}>
            {t('pipework.fill.stop')}
          </Action>
        </p>
      )}
      {fresh && result.error && <p role="alert">{result.error}</p>}
      {found?.reason && (
        <p role="alert" data-testid="pipe-fill-reason">
          {t(`pipework.fill.reason.${found.reason}`)}
          {found.nearest && (
            <>
              <br />
              {t('pipework.fill.near')}{' '}
              {[
                found.nearest.shortByMm !== null &&
                  t('pipework.fill.shortBy', { mm: fmt(found.nearest.shortByMm, 1) }),
                found.nearest.overByMm !== null &&
                  t('pipework.fill.overBy', { mm: fmt(found.nearest.overByMm, 1) }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </>
          )}
        </p>
      )}
      {found?.plans.some((x) => !x.minimumProven) && (
        <p data-testid="pipe-minimum">{t('pipework.fill.minimum')}</p>
      )}
      {found?.plans.map((x) => (
        <fieldset key={x.goal} data-testid="pipe-plan">
          <legend>{t(`pipework.fill.goal.${x.goal}`)}</legend>
          <p>
            {[
              t('pipework.fill.joints', { n: x.joints }),
              t('pipework.fill.cuts', { n: x.cuts }),
              t('pipework.fill.bought', { m: fmt(x.boughtMm / 1000, 3) }),
              t('pipework.fill.rest', { mm: fmt(x.restMm, 1) }),
              ...(x.wasteMm > 0 ? [t('pipework.fill.waste', { mm: fmt(x.wasteMm, 1) })] : []),
              x.priceCzk === null
                ? t('pipework.fill.noPrice')
                : t('pipework.fill.price', { czk: fmt(x.priceCzk, 2) }),
            ].join(' · ')}
          </p>
          {x.delta && (
            <p>
              <strong>{t('pipework.fill.compare')}</strong>{' '}
              {[
                t('pipework.fill.joints', { n: signed(x.delta.joints) }),
                t('pipework.fill.cuts', { n: signed(x.delta.cuts) }),
                t('pipework.fill.purchaseDelta', { m: signed(x.delta.boughtMm / 1000, 3) }),
                x.delta.priceCzk === null
                  ? t('pipework.fill.unknownDifference')
                  : t('pipework.fill.price', { czk: signed(x.delta.priceCzk, 2) }),
              ].join(' · ')}
            </p>
          )}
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
