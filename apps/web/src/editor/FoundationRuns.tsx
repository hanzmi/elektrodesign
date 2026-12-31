import {
  type FoundationFormwork,
  type FoundationSegment,
  type Id,
  joinFoundationSegments,
  removeFoundationSegment,
  resetFoundationWall,
  saveFoundationSegment,
  saveFoundationStrip,
  splitFoundationSegment,
} from '@ed/core';
import { type FoundationRun, type StripTakeoff, distance, lerp } from '@ed/geometry';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { NumberField, OptionalNumberField } from './fields';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const FACES = ['left', 'right', 'start', 'end'] as const;
const NO_FACES: FoundationFormwork = { left: false, right: false, start: false, end: false };

/** Vybraný úsek; po první vlastní hodnotě dostane celá stěna nové ID, výběr proto drží i stěnu. */
export const currentRun = <T extends { id: Id; wallId: Id | null }>(
  runs: readonly T[],
  selected: Id | null,
): T | undefined =>
  runs.find((r) => r.id === selected) ?? runs.find((r) => r.wallId && r.wallId === selected);

/** Rozbalovací část, která se výběrem ve výkresu otevře a jeho zrušením nezavře. */
export function Disclosure({
  reveal,
  summary,
  testId,
  children,
}: {
  reveal: boolean;
  summary: string;
  testId: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(reveal);
  // hned, ať jde na vybraný řádek rovnou posunout
  useLayoutEffect(() => {
    if (reveal) setOpen(true);
  }, [reveal]);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary data-testid={testId}>{summary}</summary>
      {children}
    </details>
  );
}

/** Které líce se bední; nezaškrtnuté leží u zeminy. */
export function FormworkFields({
  value,
  onChange,
  testId,
}: {
  value: FoundationFormwork | null;
  onChange: (v: FoundationFormwork) => void;
  testId: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="foundation-faces" title={t('foundation.formwork.hint')} data-testid={testId}>
      {FACES.map((k) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={value?.[k] ?? false}
            onChange={(e) => onChange({ ...(value ?? NO_FACES), [k]: e.target.checked })}
          />
          {t(`foundation.formwork.${k}`)}
        </label>
      ))}
    </div>
  );
}

/** Úseky pasu a úprava vybraného z nich. */
export function FoundationRuns({
  takeoff,
  selected,
  onSelect,
}: {
  takeoff: StripTakeoff;
  selected: Id | null;
  onSelect: (id: Id | null) => void;
}) {
  const { t } = useTranslation();
  const walls = useProjectStore((s) => s.project.walls);
  const { runs, strip } = takeoff;
  const marks = useFoundationMarks();
  const run = currentRun(runs, selected);
  const own = runs.filter(
    (r) =>
      r.segment &&
      (['widthMm', 'heightMm', 'topMm', 'formwork', 'stage'] as const).some(
        (k) => r.segment![k] !== null,
      ),
  );
  return (
    <Disclosure
      reveal={!!run}
      testId="strip-runs"
      summary={t('foundation.runs.title', { n: runs.length })}
    >
      {own.length > 0 && (
        <p className="hint">
          {t('foundation.runs.scopeType', { n: runs.length - own.length, own: own.length })}
        </p>
      )}
      <ul className="foundation-runs">
        {runs.map((r, i) => (
          <li key={`${r.id}:${i}`}>
            <button
              type="button"
              aria-pressed={r === run}
              data-testid="strip-run"
              onClick={() => onSelect(r === run ? null : r.id)}
            >
              <b>
                {marks.run(strip.id, r.id)} ·{' '}
                {r.wallId ? t(`wallType.${walls[r.wallId]!.type}`) : t('foundation.runs.free')} ·{' '}
                {fmt(r.axisM)} m
              </b>
              <small>
                {fmt(r.widthMm)} × {fmt(r.heightMm)} mm · {fmt(r.topMm)} → {fmt(r.bottomMm)} mm
                {own.includes(r) && ` · ${t('foundation.runs.own')}`}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {run && (
        <RunEditor
          key={run.id}
          run={run}
          runs={runs}
          stripId={strip.id}
          byType={{ ...strip, topMm: takeoff.topMm }}
          onSelect={onSelect}
        />
      )}
    </Disclosure>
  );
}

function RunEditor({
  run,
  runs,
  stripId,
  byType,
  onSelect,
}: {
  run: FoundationRun;
  runs: FoundationRun[];
  stripId: Id;
  byType: Pick<FoundationRun, 'widthMm' | 'heightMm' | 'topMm' | 'formwork' | 'stage'>;
  onSelect: (id: Id | null) => void;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [at, setAt] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // scrollIntoView může vracet Promise, efekt ho nesmí vrátit dál
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const { segment, wallId } = run;
  const save = (c: Partial<Omit<FoundationSegment, 'id'>>) =>
    dispatch(
      saveFoundationSegment({
        stripId,
        ...(segment ? { id: segment.id } : { wallId: run.wallId }),
        ...c,
      }),
    );
  const lengthMm = distance(run.a, run.b);
  const cut = toNumber(at || 'x');
  const next = runs.find(
    (r) => r !== run && r.floorId === run.floorId && r.segment && distance(run.b, r.a) <= 1,
  );
  // spojit jde jen úseky v jedné přímce; ostatní příkaz odmítne s důvodem
  const line = next && distance(run.a, next.b) > lengthMm + distance(next.a, next.b) - 1;
  return (
    <div className="foundation-run" data-testid="run-editor" ref={ref}>
      <p className="hint">{t('foundation.runs.scope')}</p>
      <Profile run={run} runs={runs} />
      <div className="heat-fields">
        {(['widthMm', 'heightMm', 'topMm'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`foundation.field.${k}`)}
            min={k === 'topMm' ? -50000 : 1}
            value={segment?.[k] ?? null}
            placeholder={t('foundation.runs.byType', { v: fmt(byType[k]) })}
            testId={`run-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        <BottomField topMm={run.topMm} heightMm={run.heightMm} testId="run-bottomMm" save={save} />
        {(['offsetMm', 'startExtMm', 'endExtMm'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.field.${k}`)}
            min={-10000}
            value={segment?.[k] ?? 0}
            testId={`run-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        <OptionalNumberField
          label={t('foundation.field.stage')}
          integer
          min={1}
          max={99}
          value={segment?.stage ?? null}
          placeholder={
            byType.stage
              ? t('foundation.runs.byType', { v: byType.stage })
              : t('foundation.runs.together')
          }
          testId="run-stage"
          onCommit={(stage) => save({ stage })}
        />
        {segment?.axis && (
          <NumberField
            label={t('foundation.field.lengthMm')}
            min={1}
            value={Math.round(lengthMm * 10) / 10}
            testId="run-length"
            onCommit={(v) => {
              const axis = segment.axis!;
              save({ axis: { ...axis, b: lerp(axis.a, axis.b, v / lengthMm) } });
            }}
          />
        )}
      </div>
      <p className="hint">{t('foundation.runs.axis')}</p>
      <label className="foundation-check">
        <input
          type="checkbox"
          checked={!!segment?.formwork}
          data-testid="run-own-formwork"
          onChange={(e) =>
            save({ formwork: e.target.checked ? (byType.formwork ?? NO_FACES) : null })
          }
        />
        {t('foundation.formwork.own')}
      </label>
      {segment?.formwork && (
        <FormworkFields
          value={segment.formwork}
          testId="run-formwork"
          onChange={(formwork) => save({ formwork })}
        />
      )}
      <form
        className="foundation-split"
        onSubmit={(e) => {
          e.preventDefault();
          if (!(cut > 0 && cut < lengthMm)) return;
          dispatch(
            splitFoundationSegment({
              stripId,
              ...(segment ? { id: segment.id } : { wallId: run.wallId! }),
              atMm: cut,
            }),
          );
          setAt('');
        }}
      >
        <label>
          {t('foundation.runs.splitAt')}
          <input
            inputMode="decimal"
            value={at}
            data-testid="run-split-at"
            onChange={(e) => setAt(e.target.value)}
          />
        </label>
        <button disabled={!(cut > 0 && cut < lengthMm)} data-testid="run-split">
          {t('foundation.runs.split')}
        </button>
      </form>
      <div className="foundation-picks">
        {segment && line && (
          <Action
            small
            data-testid="run-join"
            onClick={() =>
              dispatch(joinFoundationSegments({ stripId, ids: [segment.id, next.segment!.id] }))
            }
          >
            {t('foundation.runs.join')}
          </Action>
        )}
        {segment && wallId && (
          <Action
            small
            data-testid="run-reset"
            onClick={() => {
              onSelect(wallId);
              dispatch(resetFoundationWall({ stripId, wallId }));
            }}
          >
            {t('foundation.runs.reset')}
          </Action>
        )}
        {segment && wallId && (
          <Action
            small
            data-testid="run-detach"
            onClick={() =>
              save({
                wallId: null,
                axis: { floorId: run.floorId, a: run.a, b: run.b },
                fromMm: 0,
                toMm: null,
              })
            }
          >
            {t('foundation.runs.detach')}
          </Action>
        )}
        <Action
          small
          kind="danger"
          data-testid="run-remove"
          onClick={() => {
            onSelect(null);
            dispatch(
              segment
                ? removeFoundationSegment({ stripId, id: segment.id })
                : saveFoundationStrip({
                    id: stripId,
                    wallIds: runs.flatMap((r) =>
                      !r.segment && r.wallId && r.wallId !== wallId ? [r.wallId] : [],
                    ),
                  }),
            );
          }}
        >
          {t('foundation.runs.remove')}
        </Action>
      </div>
    </div>
  );
}

/** Dolní hrana místo výšky: horní hrana zůstane a výška se dopočítá. */
export function BottomField({
  topMm,
  heightMm,
  testId,
  save,
}: {
  topMm: number;
  heightMm: number;
  testId: string;
  save: (c: { heightMm: number }) => void;
}) {
  const { t } = useTranslation();
  return (
    <NumberField
      label={t('foundation.field.bottomMm')}
      min={-60000}
      max={topMm - 1}
      value={topMm - heightMm}
      testId={testId}
      onCommit={(v) => save({ heightMm: topMm - v })}
    />
  );
}

/** Svislý pohled podél osy: úseky na téže stěně nebo v téže přímce, kóty hran a stupně. */
function Profile({ run, runs }: { run: FoundationRun; runs: FoundationRun[] }) {
  const { t } = useTranslation();
  const u = {
    x: (run.b.x - run.a.x) / distance(run.a, run.b),
    y: (run.b.y - run.a.y) / distance(run.a, run.b),
  };
  const along = (v: { x: number; y: number }) => ({
    s: (v.x - run.a.x) * u.x + (v.y - run.a.y) * u.y,
    d: Math.abs((v.x - run.a.x) * u.y - (v.y - run.a.y) * u.x),
  });
  // jen souvislá řada úseků, do které vybraný úsek patří
  const line = runs
    .filter((r) => r.floorId === run.floorId && along(r.a).d < 1 && along(r.b).d < 1)
    .map((r) => {
      const [x, y] = [along(r.a).s, along(r.b).s];
      return { r, from: Math.min(x, y), to: Math.max(x, y) };
    })
    .sort((x, y) => x.from - y.from);
  const at = line.findIndex((x) => x.r === run);
  let [i, k] = [at, at];
  while (i > 0 && line[i]!.from - line[i - 1]!.to <= 1) i--;
  while (k < line.length - 1 && line[k + 1]!.from - line[k]!.to <= 1) k++;
  const parts = line.slice(i, k + 1);
  if (!parts.length) return null;
  const [x0, x1] = [parts[0]!.from, parts.at(-1)!.to];
  const top = Math.max(...parts.map((x) => x.r.topMm));
  const bottom = Math.min(...parts.map((x) => x.r.bottomMm));
  const [W, H, left, head] = [300, 70, 10, 16];
  const X = (v: number) => left + ((v - x0) / (x1 - x0)) * W;
  const Y = (z: number) => head + ((top - z) / (top - bottom)) * H;
  return (
    <figure className="foundation-profile">
      <figcaption>{t('foundation.runs.profile')}</figcaption>
      <svg viewBox="0 0 320 118" role="img" aria-label={t('foundation.runs.profile')}>
        {parts.map(({ r, from, to }) => (
          <g key={`${r.id}:${from}`}>
            <rect
              x={X(from)}
              y={Y(r.topMm)}
              width={X(to) - X(from)}
              height={Y(r.bottomMm) - Y(r.topMm)}
              className={r === run ? 'current' : ''}
            />
            {X(to) - X(from) > 34 && (
              <g textAnchor="middle">
                <text x={X((from + to) / 2)} y={Y(r.topMm) - 4}>
                  {fmt(r.topMm)}
                </text>
                <text x={X((from + to) / 2)} y={Y(r.bottomMm) + 11}>
                  {fmt(r.bottomMm)}
                </text>
                <text x={X((from + to) / 2)} y={(Y(r.topMm) + Y(r.bottomMm)) / 2 + 3}>
                  {fmt((to - from) / 1000)} m
                </text>
              </g>
            )}
          </g>
        ))}
      </svg>
      {parts.slice(1).map((x, n) => {
        const step = x.r.bottomMm - parts[n]!.r.bottomMm;
        return step ? (
          <small key={n} data-testid="run-step">
            {t('foundation.runs.step', { v: fmt(Math.abs(step)) })}
          </small>
        ) : null;
      })}
    </figure>
  );
}
