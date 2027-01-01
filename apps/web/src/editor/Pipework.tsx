import { type Id, type PipeRun, type PipeUse, effectiveRouteNodes } from '@ed/core';
import { pipePrices } from '@ed/electrical';
import {
  type PipeAssembly,
  addPipeParts,
  layPipeRun,
  pipeBill,
  pipeAssemblies,
  pipeMountSteps,
  pipeClashes,
  remainingPipeEdges,
  removePipeRun,
  savePipeRun,
  splitPipeRoute,
} from '@ed/geometry';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Disclosure } from './FoundationRuns';
import { PipeBuild } from './PipeBuild';
import { PipeCuts, PipeFindings } from './PipeFindings';
import { PipePartForm } from './PipePartForm';
import { PipeProducts } from './PipeProducts';
import { PipeTargetPicker } from './PipeTarget';
import { PipeProfile } from './PipeworkMap';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { NO_PIPE_VIEW, type PipePick, type PipeView, currentPipes } from './pipeView';

const fmt = (n: number, digits = 1) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Potrubí ze skutečných dílů pod domem: kanalizace nebo odvětrání, podle `use`. */
export function Pipework({
  use,
  floorId,
  view,
  setView,
  pick,
}: {
  use: PipeUse;
  /** Podlaží, na kterém vznikne nová sestava. */
  floorId: Id;
  view: PipeView;
  setView: (v: PipeView) => void;
  pick: PipePick;
}) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const now = currentPipes(p, use, view);
  const { a, list, preview } = now;
  const work = p.pipework;
  const part = a?.parts.find((x) => x.part.id === view.partId);
  const clashes = pipeClashes(p).filter((x) => x.runId === a?.run.id);
  const bill = useMemo(() => (a ? pipeBill(p, a.run.id) : null), [p, a]);
  const products = work?.products.filter((x) => x.uses.includes(use)).length ?? 0;
  const jump = (x: { partId: Id | null; at: [number, number, number] }) =>
    setView({
      ...view,
      runId: a!.run.id,
      partId: x.partId,
      draft: null,
      spot: { floorId: a!.run.floorId, at: x.at },
    });
  return (
    <div className="foundation" data-testid="pipework">
      <h4>{t(`pipework.title.${use}`)}</h4>
      <p className="hint">{t(`pipework.hint.${use}`)}</p>
      {list.length > 0 && (
        <ul className="foundation-runs">
          {list.map((x) => (
            <li key={x.run.id}>
              <button
                type="button"
                aria-pressed={x === a}
                data-testid="pipe-run"
                onClick={() => setView({ ...NO_PIPE_VIEW, runId: x.run.id })}
              >
                <b>
                  {x.mark} · {x.run.name}
                </b>
                <small>{runFacts(x, t)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {a && (
        <>
          {a.parts.length > 0 && (
            <PipeProfile
              a={a}
              ghost={preview && 'assembly' in preview ? preview.assembly : null}
              partId={view.partId}
              onPart={(partId) => setView({ ...view, partId, draft: null, spot: null })}
            />
          )}
          {part && <PipePartForm key={part.part.id} a={a} x={part} view={view} setView={setView} />}
          <PipeBuild now={{ ...now, a }} view={view} setView={setView} pick={pick} />
          {bill && <PipeFindings a={a} clashes={clashes} bill={bill} jump={jump} />}
          {bill && <PipeCuts a={a} bill={bill} />}
          {a.parts.length > 0 && (
            <Disclosure
              reveal={false}
              testId="pipe-parts"
              summary={t('pipework.parts', { n: a.parts.length })}
            >
              <p>
                {t('pipework.run.from')} {t(`pipework.run.froms.${a.run.use}.${a.run.from}`)} ·{' '}
                {t('pipework.mount.datum')}
              </p>
              <ol className="foundation-runs">
                {pipeMountSteps(pipeAssemblies(p), a.run.id).map(
                  ({ piece: x, installation: step }) => (
                    <li key={x.part.id}>
                      <button
                        type="button"
                        aria-pressed={x.part.id === view.partId}
                        data-testid="pipe-part"
                        onClick={() =>
                          setView({
                            ...view,
                            ...{ draft: null, spot: null },
                            partId: x.part.id === view.partId ? null : x.part.id,
                          })
                        }
                      >
                        <b>
                          {x.mark} · {x.product.name}
                          {x.product.code && ' · ' + x.product.code}
                        </b>
                        <small>
                          {step.parentMark
                            ? t('pipework.mount.parent', {
                                mark: step.parentMark,
                                n: step.parentEndNumber,
                              })
                            : t('pipework.mount.start')}
                          {' → '}
                          {t('pipework.part.end', { n: step.ownEndNumber })}
                          {' · '}
                          {x.ends[x.part.own]!.insertMm === null
                            ? t('pipework.mount.unknown')
                            : t('pipework.part.insertion', {
                                mm: fmt(x.ends[x.part.own]!.insertMm!),
                              })}
                        </small>
                        <small>
                          {x.ends
                            .map((e) =>
                              t('pipework.mount.invert', {
                                n: e.index + 1,
                                z: e.invertMm === null ? '—' : fmt(e.invertMm),
                              }),
                            )
                            .join(' · ')}
                        </small>
                        <small>
                          {[
                            x.part.plainMm !== null
                              ? t('pipework.part.plainIs', { mm: fmt(x.part.plainMm) })
                              : x.lengthMm !== null &&
                                t('pipework.part.length', { mm: fmt(x.lengthMm) }),
                            x.part.trimMm > 0 &&
                              t('pipework.part.trimIs', { mm: fmt(x.part.trimMm) }),
                            step.source?.kind === 'stock' && t('foundation.assembly.fromStock'),
                            step.sourceMark &&
                              t('pipework.mount.source', { mark: step.sourceMark }),
                            x.slopePct !== null &&
                              t('pipework.build.slope', { pct: fmt(x.slopePct, 2) }),
                            x.part.locked && t('pipework.part.locked'),
                            x.part.origin === 'auto' && t('pipework.part.auto'),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </button>
                    </li>
                  ),
                )}
              </ol>
            </Disclosure>
          )}
          <Disclosure
            reveal={!a.parts.length}
            testId="pipe-run-settings"
            summary={t('pipework.run.settings', { mark: a.mark })}
          >
            <RunForm key={a.run.id} a={a} pick={pick} />
          </Disclosure>
        </>
      )}
      <Disclosure
        key={products ? 'ready' : 'empty'}
        reveal={!products}
        testId="pipe-catalog-open"
        summary={t('pipework.catalog.title', { n: products })}
      >
        <PipeProducts use={use} />
      </Disclosure>
      <NewRun
        use={use}
        floorId={floorId}
        first={!list.length}
        onNew={(runId) => setView({ ...NO_PIPE_VIEW, runId })}
      />
    </div>
  );
}
function runFacts(x: PipeAssembly, t: TFunction) {
  const mm = x.parts.reduce((n, v) => n + v.gainMm, 0);
  return [
    t('pipework.run.count', { n: x.parts.length }),
    `${fmt(mm / 1000, 2)} m`,
    t('pipework.run.issues', { n: x.issues.length }),
    x.run.locked && t('pipework.part.locked'),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Začátek a společné údaje sestavy. */
function RunForm({ a, pick }: { a: PipeAssembly; pick: PipePick }) {
  const { run } = a;
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { start, startEnd } = run;
  const save = (c: Omit<Parameters<typeof savePipeRun>[0], 'id'>) =>
    dispatch(savePipeRun({ id: run.id, ...c }));
  const direction = start.vertical ?? 'slope';
  const profiles = p.pipework?.profiles ?? [];
  if (run.locked)
    return (
      <Action small data-testid="pipe-run-unlock" onClick={() => save({ locked: false })}>
        {t('pipework.run.unlock')}
      </Action>
    );
  return (
    <div data-testid="pipe-run-form">
      <div className="heat-fields">
        <TextField
          label={t('pipework.run.name')}
          value={run.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        {(['x', 'y', 'zMm'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`pipework.target.${k}`)}
            value={start[k]}
            testId={`pipe-start-${k}`}
            onCommit={(v) => save({ start: { ...start, [k]: v } })}
          />
        ))}
        <NumberField
          label={t('pipework.run.azimuth')}
          value={start.azimuthDeg}
          testId="pipe-start-azimuth"
          onCommit={(azimuthDeg) => save({ start: { ...start, azimuthDeg } })}
        />
        <SelectField
          label={t('pipework.run.direction')}
          value={direction}
          testId="pipe-start-direction"
          options={(['slope', 'up', 'down'] as const).map((k) => [
            k,
            t(`pipework.run.directions.${k}`),
          ])}
          onChange={(v) =>
            save({
              start: {
                ...start,
                risePct: v === 'slope' ? 0 : null,
                vertical: v === 'slope' ? null : (v as 'up' | 'down'),
              },
            })
          }
        />
        {start.risePct !== null && (
          <NumberField
            label={t('pipework.run.rise')}
            value={start.risePct}
            testId="pipe-start-rise"
            onCommit={(risePct) => save({ start: { ...start, risePct } })}
          />
        )}
        {!run.parts.length && (
          <SelectField
            label={t('pipework.run.from')}
            value={run.from}
            testId="pipe-start-from"
            options={(['outlet', 'inlet'] as const).map((k) => [
              k,
              t(`pipework.run.froms.${run.use}.${k}`),
            ])}
            onChange={(v) => save({ from: v as PipeRun['from'] })}
          />
        )}
        <SelectField
          label={t('pipework.run.startEnd')}
          value={startEnd ? `${startEnd.joint}/${startEnd.profileId}` : ''}
          testId="pipe-start-end"
          options={[
            ['', t('foundation.unset')],
            ...profiles.flatMap((x) =>
              (['socket', 'spigot'] as const).map((j): [string, string] => [
                `${j}/${x.id}`,
                `${x.name} · ${t(`pipework.joint.${j}`)}`,
              ]),
            ),
          ]}
          onChange={(v) => {
            const [joint, profileId] = v.split('/');
            save({
              startEnd: v
                ? { joint: joint as 'socket' | 'spigot', profileId: profileId as Id }
                : null,
            });
          }}
        />
        {run.use === 'sewage' && (
          <OptionalNumberField
            label={t('pipework.run.minSlope')}
            above={0}
            value={run.minSlopePct}
            testId="pipe-min-slope"
            placeholder={
              p.serviceSettings?.minSlopePct
                ? fmt(p.serviceSettings.minSlopePct, 2)
                : t('foundation.unset')
            }
            onCommit={(minSlopePct) => save({ minSlopePct })}
          />
        )}
        <TextField
          label={t('pipework.part.note')}
          value={run.note}
          onCommit={(note) => save({ note: note.trim() })}
        />
      </div>
      <PipeTargetPicker
        a={a}
        value={run.startTarget}
        label={t('pipework.run.startTarget')}
        name="startTarget"
        pick={pick}
        onChange={(startTarget) => save({ startTarget })}
      />
      <div className="foundation-picks">
        <Action
          small
          aria-pressed={pick.active === 'start'}
          data-testid="pipe-pick-start"
          onClick={() =>
            pick.active === 'start'
              ? pick.stop()
              : pick.start('start', (at) => save({ start: { ...start, x: at.x, y: at.y } }))
          }
        >
          {t(pick.active === 'start' ? 'pipework.target.picking' : 'pipework.run.pick')}
        </Action>
        <Action small onClick={() => save({ locked: true })}>
          {t('pipework.run.lock')}
        </Action>
        <Action
          small
          kind="danger"
          data-testid="pipe-run-remove"
          onClick={() => dispatch(removePipeRun({ id: run.id }))}
        >
          {t('pipework.run.remove')}
        </Action>
      </div>
      {run.replaces.length > 0 && (
        <p>
          {t('pipework.run.replaces', { n: run.replaces.length })}{' '}
          <Action small onClick={() => save({ replaces: [] })}>
            {t('pipework.run.keepRoute')}
          </Action>
        </p>
      )}
    </div>
  );
}

/** Nová prázdná sestava, nebo rozložení nakreslené osy na trubky a kolena. */
function NewRun({
  use,
  floorId,
  first,
  onNew,
}: {
  use: PipeUse;
  floorId: Id;
  first: boolean;
  onNew: (runId: Id) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [from, setFrom] = useState('');
  const [joint, setJoint] = useState('');
  const runs = p.pipework?.runs ?? [];

  const nodes = effectiveRouteNodes(p);
  // konce nakreslených tras kanalizace, ze kterých se dá začít
  const ends =
    use === 'sewage'
      ? Object.values(p.routes)
          .filter((r) => r.discipline === 'waste')
          .flatMap((r) => {
            const edges = remainingPipeEdges(p, r.id);
            if (!edges.length) return [];
            const all = edges.flatMap((e) => [e.a, e.b]);
            return all
              .filter((n) => all.filter((k) => k === n).length === 1 && nodes[n])
              .map((n): [string, string] => [
                `${r.id}/${n}`,
                t('pipework.split.end', {
                  name: r.label,
                  x: fmt(nodes[n]!.x, 0),
                  y: fmt(nodes[n]!.y, 0),
                  z: fmt(nodes[n]!.zMm, 0),
                }),
              ]);
          })
      : [];
  const split = useMemo(() => {
    const [routeId, fromNodeId] = from.split('/') as [Id, Id];
    const [kind, profileId] = joint.split('/') as ['socket' | 'spigot', Id];
    if (!routeId || !fromNodeId || !profileId) return null;
    return splitPipeRoute(p, { routeId, fromNodeId, profileId, joint: kind }, pipePrices(p));
  }, [p, from, joint]);
  const made = () => {
    const s = useProjectStore.getState();
    const last = s.project.pipework?.runs.at(-1);
    if (!s.commandError && last) onNew(last.id);
  };
  const name = t(`pipework.run.default.${use}`, {
    n: runs.filter((r) => r.use === use).length + 1,
  });
  return (
    <Disclosure reveal={first} testId="pipe-new" summary={t('pipework.new.title')}>
      <Action
        small
        data-testid="pipe-new-empty"
        onClick={() => {
          dispatch(
            savePipeRun({
              ...{ use, floorId, name },
              from: use === 'sewage' ? 'outlet' : 'inlet',
              start: { x: 0, y: 0, zMm: 0, azimuthDeg: 0, risePct: 0, vertical: null },
            }),
          );
          made();
        }}
      >
        {t('pipework.new.empty')}
      </Action>
      {ends.length > 0 && (p.pipework?.profiles.length ?? 0) > 0 && (
        <>
          <h5>{t('pipework.split.title')}</h5>
          <div className="heat-fields">
            <SelectField
              label={t('pipework.split.from')}
              value={from}
              testId="pipe-split-from"
              options={[['', t('pipework.insert.pick')], ...ends]}
              onChange={setFrom}
            />
            <SelectField
              label={t('pipework.run.startEnd')}
              value={joint}
              testId="pipe-split-end"
              options={[
                ['', t('pipework.insert.pick')],
                ...p.pipework!.profiles.flatMap((x) =>
                  (['socket', 'spigot'] as const).map((j): [string, string] => [
                    `${j}/${x.id}`,
                    `${x.name} · ${t(`pipework.joint.${j}`)}`,
                  ]),
                ),
              ]}
              onChange={setJoint}
            />
          </div>
          {split && (
            <div data-testid="pipe-split">
              <p>
                {[
                  t('pipework.run.count', { n: split.parts.length }),
                  t('pipework.fill.joints', { n: split.joints }),
                  t('pipework.fill.cuts', { n: split.cuts }),
                  t('pipework.fill.bought', { m: fmt(split.boughtMm / 1000, 3) }),
                  t('pipework.fill.rest', { mm: fmt(split.restMm) }),
                  ...(split.wasteMm > 0
                    ? [t('pipework.fill.waste', { mm: fmt(split.wasteMm, 1) })]
                    : []),
                  split.priceCzk === null
                    ? t('pipework.fill.noPrice')
                    : t('pipework.fill.price', { czk: fmt(split.priceCzk, 2) }),
                ].join(' · ')}
              </p>
              <p>
                {t('pipework.split.coverage', {
                  done: split.run.replaces.length,
                  left: split.estimatedEdgeIds.length,
                })}
              </p>
              {split.gap && (
                <p>
                  {t('pipework.fill.gap', {
                    along: fmt(split.gap.alongMm),
                    side: fmt(split.gap.sideMm),
                    up: fmt(split.gap.upMm),
                  })}
                </p>
              )}
              {split.extension ? (
                <p>
                  {t('pipework.split.extend', {
                    name: runs.find((r) => r.id === split.extension?.runId)?.name,
                  })}
                </p>
              ) : (
                runs.some((r) =>
                  r.replaces.some((id) => p.routeEdges[id]?.routeId === from.split('/')[0]),
                ) && <p role="alert">{t('pipework.split.boundary')}</p>
              )}
              {split.parts.length > 0 && (
                <details>
                  <summary>{t('pipework.split.order')}</summary>
                  <ol>
                    {split.parts.map((part, i) => (
                      <li key={i}>
                        {p.pipework!.products.find((x) => x.id === part.productId)?.name}
                        {part.trimMm
                          ? ' · ' + t('pipework.part.trimIs', { mm: fmt(part.trimMm) })
                          : ''}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {split.stop && (
                <p role="alert">
                  {t('pipework.split.stop', {
                    why: t(`pipework.fill.reason.${split.stop.reason}`),
                    angle: split.stop.angleDeg ? ` (${fmt(split.stop.angleDeg)}°)` : '',
                  })}
                </p>
              )}
              <Action
                small
                kind="primary"
                data-testid="pipe-split-use"
                {...(!split.parts.length && { reason: t('pipework.split.nothing') })}
                onClick={() => {
                  if (split.extension) {
                    dispatch(addPipeParts({ ...split.extension, parts: split.parts }));
                    if (!useProjectStore.getState().commandError) onNew(split.extension.runId);
                    return;
                  }
                  dispatch(layPipeRun({ run: { ...split.run, name }, parts: split.parts }));
                  made();
                }}
              >
                {t(split.extension ? 'pipework.split.append' : 'pipework.split.use')}
              </Action>
            </div>
          )}
        </>
      )}
    </Disclosure>
  );
}
