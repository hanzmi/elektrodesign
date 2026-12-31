import type { Id, Project } from '@ed/core';
import { foundationLines } from '@ed/electrical';
import {
  FOUNDATION_STEPS,
  type FoundationTakeoff,
  type Vec2,
  buildingModel,
  distance,
  foundationGaps,
  foundationTakeoff,
} from '@ed/geometry';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomRow } from '../bomView';
import { FOUNDATION_MODES, stepOn, useFoundationNav } from '../foundationNav';
import { runFunction } from '../functions';
import { useNavStore } from '../navigate';
import { useModules } from '../professions';
import { useProjectStore } from '../store';
import { Action, Notice } from '../ui/controls';
import { FoundationPanel, issueStep } from './FoundationPanel';
import { FoundationPlan, PLAN_PX } from './FoundationPlan';
import { FoundationSection } from './FoundationSection';
import { ZoomBox } from './ZoomBox';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
/** Kolik je v řezu vidět na každou stranu od vybraného pasu, mm. */
const AROUND = 1500;

export type CutKind = 'strip' | 'x' | 'y';
/** Vedení řezu: kolmo vybraným pasem, nebo celou stavbou v daném podílu její šířky. */
function cutLine(
  p: Project,
  takeoff: FoundationTakeoff,
  kind: CutKind,
  share: number,
  stripId: Id | null,
  wallId: Id | null,
): [Vec2, Vec2] | null {
  if (kind === 'strip') {
    const own = takeoff.pieces.filter((x) => x.stripId === stripId);
    const id = (own.find((x) => x.wallId === wallId) ?? own[0])?.wallId;
    const wall = id && p.walls[id];
    const w = wall && { a: p.wallNodes[wall.startNode]!, b: p.wallNodes[wall.endNode]! };
    const len = w ? distance(w.a, w.b) : 0;
    if (!w || !len) return null;
    const at = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    const n = { x: (-(w.b.y - w.a.y) / len) * AROUND, y: ((w.b.x - w.a.x) / len) * AROUND };
    // vodorovný řez se čte zleva doprava
    const s = n.x < 0 || (n.x === 0 && n.y < 0) ? -1 : 1;
    return [
      { x: at.x - s * n.x, y: at.y - s * n.y },
      { x: at.x + s * n.x, y: at.y + s * n.y },
    ];
  }
  const points = [...takeoff.pieces.flatMap((x) => x.polygon), ...takeoff.polygons.flat()];
  if (!points.length) return null;
  const range = (k: 'x' | 'y') => {
    const v = points.map((q) => q[k]);
    return [Math.min(...v), Math.max(...v)] as const;
  };
  const other = kind === 'x' ? 'y' : 'x';
  const [a, b] = range(kind);
  const [c, d] = range(other);
  const at = c + ((d - c) * share) / 100;
  return [
    { [kind]: a - 400, [other]: at } as unknown as Vec2,
    { [kind]: b + 400, [other]: at } as unknown as Vec2,
  ];
}

/** Stavba → Základy: půdorys, řez a výkaz s nastavením kroku vpravo. */
export function FoundationView() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const commandError = useProjectStore((s) => s.commandError);
  const disabled = useModules((s) => s.disabled);
  const nav = useFoundationNav();
  const { mode, stripId, wallId, picking, from } = nav;
  const steps = FOUNDATION_STEPS.filter((s) => stepOn(s, disabled));
  const { step } = nav;
  const usable = steps.includes(step);
  useEffect(() => {
    if (!usable && steps[0]) useFoundationNav.setState({ step: steps[0] });
  });
  // rozepsaný výběr stěn patří jen k otevřené ploše
  useEffect(() => () => useFoundationNav.setState({ picking: null }), []);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const [kind, setKind] = useState<CutKind>('strip');
  const [share, setShare] = useState(50);

  const takeoff = foundationTakeoff(p);
  const model = buildingModel(p);
  const gaps = foundationGaps(p);
  const strip = takeoff.strips.find((x) => x.strip.id === stripId);
  const real = kind === 'strip' && !strip ? 'x' : kind;
  const cut = useMemo(
    () => cutLine(p, takeoff, real, share, stripId, wallId),
    [p, takeoff, real, share, stripId, wallId],
  );
  const open = (s: (typeof steps)[number]) =>
    gaps.filter((x) => x.step === s).length +
    takeoff.issues.filter((x) => issueStep(p, x) === s).length;
  if (!usable) return null;
  return (
    <div className="foundation-view" data-testid="foundation-view">
      <div className="foundation-bar">
        {from && (
          <Action
            small
            data-testid="foundation-back"
            onClick={() => useProjectStore.getState().setMainView(from)}
          >
            {t('foundation.back')}
          </Action>
        )}
        <div role="group" aria-label={t('foundation.steps')}>
          {steps.map((s) => {
            const n = open(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={step === s}
                data-testid={`step-${s}`}
                onClick={() => useFoundationNav.setState({ step: s, picking: null })}
              >
                {t(`foundation.step.${s}`)}
                {n > 0 && (
                  <span className="foundation-count" title={t('foundation.toDo', { n })}>
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div role="group" aria-label={t('foundation.modes')} className="end">
          {FOUNDATION_MODES.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              data-testid={`mode-${m}`}
              onClick={() => useFoundationNav.setState({ mode: m })}
            >
              {t(`foundation.mode.${m}`)}
            </button>
          ))}
        </div>
        <div ref={setBar} hidden={mode !== 'plan'} />
        <Action
          small
          reason={p.foundation ? undefined : t('foundation.nothing')}
          onClick={() =>
            takeoff.floorId &&
            useNavStore.setState({ model3: { floorId: takeoff.floorId, focus: null } })
          }
        >
          {t('foundation.show3d')}
        </Action>
      </div>
      {commandError && (
        <Notice kind="error">{t('editor.commandRejected', { message: commandError })}</Notice>
      )}
      <div className="foundation-main">
        <div className="foundation-stage">
          <Stage hidden={mode !== 'plan'}>
            <ZoomBox width={PLAN_PX} testId="foundation-zoom" barHost={bar} stopAtFit>
              {(zoom) => <FoundationPlan project={p} takeoff={takeoff} cut={cut} zoom={zoom} />}
            </ZoomBox>
          </Stage>
          {mode === 'section' && (
            <div className="foundation-cut">
              <div className="model-tools">
                <select
                  aria-label={t('foundation.cut.label')}
                  data-testid="cut-kind"
                  value={real}
                  onChange={(e) => setKind(e.target.value as CutKind)}
                >
                  <option value="strip" disabled={!strip}>
                    {t('foundation.cut.strip')}
                  </option>
                  <option value="x">{t('space.alongX')}</option>
                  <option value="y">{t('space.alongY')}</option>
                </select>
                {real !== 'strip' && (
                  <label>
                    {t('space.position')}{' '}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={0.5}
                      value={share}
                      data-testid="cut-position"
                      onChange={(e) => setShare(Number(e.target.value))}
                    />
                  </label>
                )}
              </div>
              {cut ? (
                <FoundationSection project={p} model={model} cut={cut} />
              ) : (
                <p>{t('foundation.emptySection')}</p>
              )}
              <p className="hint">{t('foundation.sectionHint')}</p>
            </div>
          )}
          {mode === 'table' && <Table project={p} takeoff={takeoff} />}
        </div>
        {!(mode === 'table' && !picking && !strip && step !== 'earthing') && <FoundationPanel />}
      </div>
      <Results project={p} takeoff={takeoff} toDo={open(step)} />
    </div>
  );
}

/** Půdorys zůstává v DOM, aby přepnutí na řez nebo výkaz nezměnilo přiblížení. */
function Stage({ hidden, children }: { hidden: boolean; children: React.ReactNode }) {
  return (
    <div className="foundation-plan" hidden={hidden}>
      {children}
    </div>
  );
}

function Results({
  project: p,
  takeoff,
  toDo,
}: {
  project: Project;
  takeoff: FoundationTakeoff;
  toDo: number;
}) {
  const { t } = useTranslation();
  const { step, stripId } = useFoundationNav();
  const own = takeoff.strips.filter((x) => (step === 'blocks') === !!x.strip.blocks);
  const chosen = own.filter((x) => x.strip.id === stripId);
  const strips = chosen.length ? chosen : own;
  /** Součet; chybí-li některému pasu údaj, je vidět, že jde jen o část. */
  const sum = (k: 'concreteM3' | 'rebarKg', unit: string) => {
    const known = strips.filter((x) => x[k] !== null);
    if (!known.length) return t('foundation.unset');
    const text = `${fmt(known.reduce((s, x) => s + x[k]!, 0))} ${unit}`;
    return known.length < strips.length ? t('foundation.partly', { v: text }) : text;
  };
  const length = `${fmt(strips.reduce((s, x) => s + x.lengthM, 0))} m`;
  const slab = p.foundation?.slab;
  const rows: [string, string][] =
    step === 'earthing'
      ? []
      : step === 'strips'
        ? strips.length
          ? [
              ['length', length],
              ['concrete', sum('concreteM3', 'm³')],
              ['rebar', sum('rebarKg', 'kg')],
            ]
          : []
        : step === 'blocks'
          ? strips.length
            ? [
                ['blocks', `${fmt(strips.reduce((s, x) => s + x.blocks, 0))} ks`],
                ['fill', sum('concreteM3', 'm³')],
                ['rebar', sum('rebarKg', 'kg')],
              ]
            : []
          : step === 'gravel'
            ? takeoff.layers.length
              ? [
                  ['volume', `${fmt(takeoff.layers.reduce((s, l) => s + l.volumeM3, 0))} m³`],
                  [
                    'excavation',
                    takeoff.excavationM3 === null
                      ? t('foundation.unset')
                      : `${fmt(takeoff.excavationM3)} m³`,
                  ],
                ]
              : []
            : takeoff.slab
              ? step === 'mesh'
                ? slab?.mesh
                  ? [['mesh', `${fmt(takeoff.slab.areaM2 * slab.meshLayers)} m²`]]
                  : []
                : [
                    ['area', `${fmt(takeoff.slab.areaM2)} m²`],
                    ['concrete', `${fmt(takeoff.slab.concreteM3)} m³`],
                  ]
              : [];
  if (!rows.length) return null;
  return (
    <dl className="foundation-results" data-testid="foundation-results">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{t(`foundation.total.${k}`)}</dt>
          <dd data-testid={`total-${k}`}>{v}</dd>
        </div>
      ))}
      <div>
        <dt>{t('foundation.total.toDo')}</dt>
        <dd data-testid="total-toDo">{toDo}</dd>
      </div>
    </dl>
  );
}

/** Materiál celých základů a rozpad pasů po stěnách s cestou zpět do půdorysu. */
function Table({ project: p, takeoff }: { project: Project; takeoff: FoundationTakeoff }) {
  const { t } = useTranslation();
  const lines = useMemo(() => foundationLines(p), [p]);
  if (!lines.length) return <p className="foundation-table">{t('foundation.nothing')}</p>;
  const show = (stripId: Id, wallId: Id | null, blocks: boolean) =>
    useFoundationNav.setState({
      mode: 'plan',
      step: blocks ? 'blocks' : 'strips',
      stripId,
      wallId,
      picking: null,
    });
  return (
    <div className="foundation-table">
      <h3>{t('foundation.materials')}</h3>
      <table className="ui-table" data-testid="foundation-materials">
        <thead>
          <tr>
            <th>{t('budget.item')}</th>
            <th>{t('finish.qty')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const { name, unit } = bomRow(p, l, t);
            return (
              <tr key={l.key}>
                <td>{name}</td>
                <td>
                  {fmt(l.qty)} {unit}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Action onClick={() => runFunction('budget.summary')}>{t('finish.budget')}</Action>
      {takeoff.strips.length > 0 && (
        <>
          <h3>{t('foundation.byStrip')}</h3>
          <table className="ui-table" data-testid="foundation-strips-table">
            <thead>
              <tr>
                <th>{t('foundation.field.name')}</th>
                <th>{t('foundation.total.length')}</th>
                <th>{t('foundation.total.area')}</th>
                <th>{t('foundation.total.concrete')}</th>
              </tr>
            </thead>
            <tbody>
              {takeoff.strips.map((x) => (
                <tr key={x.strip.id}>
                  <td>
                    <button
                      type="button"
                      className="linklike"
                      onClick={() => show(x.strip.id, null, !!x.strip.blocks)}
                    >
                      {x.strip.name}
                    </button>
                  </td>
                  <td>{fmt(x.lengthM)} m</td>
                  <td>{fmt(x.areaM2)} m²</td>
                  <td>
                    {x.concreteM3 === null ? t('foundation.unset') : `${fmt(x.concreteM3, 3)} m³`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="hint">{t('foundation.note')}</p>
    </div>
  );
}
