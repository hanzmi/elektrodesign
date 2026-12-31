import { batchContext } from '@ed/core';
import {
  type CableRemedy,
  type CableRow,
  type CableSizingReport,
  REMEDY_KINDS,
  type RemedyKind,
  type SeparatedRoutes,
  proposeCableRemedy,
  remedyAvailable,
  remedyState,
  solvedBySplit,
  withoutSharedCorridors,
} from '@ed/electrical';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { startRoutePlan } from '../compute/routePlan';
import { remedyLines } from '../proposalText';
import { autoCtx, ids, useProjectStore } from '../store';
import { Action } from '../ui/controls';
import './cable-remedy.css';
import { metres, tableFor, useAnalysisInput } from './routing';

const num = (v: number | null) =>
  v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: 1 });
const lengthOf = (rows: readonly CableRow[]) => rows.reduce((n, r) => n + (r.lengthMm ?? 0), 0);
const lostOf = (rows: readonly CableRow[]) =>
  rows.filter((r) => r.status === 'noRoute' || r.status === 'direct').length;

/** Náprava přetížených kabelů: porovnání tří možností po obvodech a jejich společné použití. */
export function CableRemedyPanel(props: {
  report: CableSizingReport;
  cables: readonly CableRow[];
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  // návrh platí jen pro stav, ze kterého vznikl
  const [askedFor, setAskedFor] = useState<typeof project | null>(null);
  const over = props.report.rows.some(
    (r) => r.kind !== 'led' && (r.load.status === 'over' || r.drop.status === 'over'),
  );
  if (askedFor === project && over)
    return <RemedyForm cables={props.cables} onClose={() => setAskedFor(null)} />;
  if (!over) return null;
  return (
    <p>
      <Action kind="primary" data-testid="remedy-propose" onClick={() => setAskedFor(project)}>
        {t('remedy.propose')}
      </Action>
    </p>
  );
}

function RemedyForm({ cables, onClose }: { cables: readonly CableRow[]; onClose: () => void }) {
  const { t } = useTranslation();
  const { project, batch } = useProjectStore();
  const input = useAnalysisInput();
  const { opts } = input;
  const today = useMemo(() => remedyState(project, cables, opts), [project, cables, opts]);
  const [apart, setApart] = useState<(SeparatedRoutes & { solved: Set<string> }) | null>(null);
  const splittable = today.remedies.some((r) => remedyAvailable(r, 'split'));
  // nové trasy se počítají na pozadí, zavřením panelu nebo změnou projektu se výpočet zruší
  useEffect(() => {
    if (!splittable) return;
    const setting = withoutSharedCorridors(project, ids);
    return startRoutePlan(
      { ...input, project: setting.project },
      ({ plan }) => {
        const state = remedyState(plan.preview, tableFor(plan.preview, opts).rows, opts);
        setApart({
          state,
          setting: setting.command,
          commands: plan.commands,
          solved: solvedBySplit(today, state),
        });
      },
      undefined,
      undefined,
      undefined,
      true,
    );
  }, [splittable, project, input.opts, today]);

  const can = (r: CableRemedy, kind: RemedyKind) =>
    remedyAvailable(r, kind) && (kind !== 'split' || !!apart?.solved.has(r.key));
  const [picked, setPicked] = useState<ReadonlyMap<string, RemedyKind | null>>(new Map());
  /** Bez výběru se nabídne větší průřez: obvod dál unese to, co dnes. */
  const choices = useMemo(() => {
    const out = new Map<string, RemedyKind>();
    for (const r of today.remedies) {
      const own = picked.get(r.key);
      const kind = own === undefined ? (remedyAvailable(r, 'section') ? 'section' : null) : own;
      if (kind) out.set(r.key, kind);
    }
    return out;
  }, [today, picked]);
  const plan = useMemo(
    () => proposeCableRemedy(today, choices, { ...opts, ids }, apart),
    [today, choices, opts, apart],
  );

  const option = (r: CableRemedy, kind: RemedyKind) => {
    const lines: string[] = [];
    if (kind === 'section' && !r.section.reason) {
      const types = [...new Set(r.section.changes.map((c) => c.to))].join(', ');
      lines.push(t('remedy.changed', { count: r.section.changes.length, types }));
      if (r.section.left) lines.push(t('remedy.left', { count: r.section.left }));
    }
    if (kind === 'breaker' && !r.breaker.reason) {
      lines.push(t('remedy.toA', { from: num(r.inA), to: num(r.breaker.toA) }));
      if (r.breaker.loadUnknown) lines.push(t('remedy.loadUnknown'));
    }
    if (kind === 'split' && !r.split.reason) {
      lines.push(t('remedy.max', { count: r.split.maxCircuits! }));
      lines.push(
        t(
          !apart
            ? 'remedy.splitBusy'
            : apart.solved.has(r.key)
              ? 'remedy.splitOk'
              : 'remedy.splitOver',
        ),
      );
    }
    const { reason } = r[kind];
    if (reason) lines.push(t(`remedy.reason.${reason}`));
    return (
      <td key={kind} data-testid={`remedy-${kind}`}>
        <label className="remedy-option">
          <input
            type="radio"
            name={`remedy-${r.key}`}
            aria-label={t(`remedy.kind.${kind}`)}
            disabled={!can(r, kind)}
            checked={choices.get(r.key) === kind}
            onChange={() => setPicked(new Map(picked).set(r.key, kind))}
          />
          <span>
            {lines.map((l) => (
              <span key={l}>{l}</span>
            ))}
          </span>
        </label>
      </td>
    );
  };
  const moved = apart && plan.split ? apart.state.cables : null;
  const lost = moved ? lostOf(moved) : 0;
  const diff = moved ? lengthOf(moved) - lengthOf(cables) : 0;
  const count = plan.changes.length + (plan.split ? 1 : 0);

  return (
    <section className="remedy" data-testid="remedy" aria-label={t('remedy.title')}>
      <h4>{t('remedy.title')}</h4>
      <p className="hint">{t('remedy.intro')}</p>
      <label className="remedy-all">
        {t('remedy.all')}
        <select
          data-testid="remedy-all"
          value=""
          onChange={(e) => {
            const kind = e.target.value as RemedyKind | 'keep';
            const next = new Map(picked);
            for (const r of today.remedies)
              if (kind === 'keep') next.set(r.key, null);
              else if (can(r, kind)) next.set(r.key, kind);
            setPicked(next);
          }}
        >
          <option value="" disabled>
            {t('remedy.allPick')}
          </option>
          {REMEDY_KINDS.map((k) => (
            <option key={k} value={k} disabled={!today.remedies.some((r) => can(r, k))}>
              {t(`remedy.kind.${k}`)}
            </option>
          ))}
          <option value="keep">{t('remedy.keep')}</option>
        </select>
      </label>
      <div className="table-scroll">
        <table className="cables-table remedy-table">
          <thead>
            <tr>
              <th>{t('remedy.circuit')}</th>
              {REMEDY_KINDS.map((k) => (
                <th key={k}>{t(`remedy.kind.${k}`)}</th>
              ))}
              <th>{t('remedy.keep')}</th>
            </tr>
          </thead>
          <tbody>
            {today.remedies.map((r) => (
              <tr key={r.key} data-testid="remedy-row" data-circuit={r.circuit}>
                <td>
                  <strong>{r.circuit}</strong>
                  <div className="meta">
                    {r.inA !== null && t('remedy.breakerNow', { a: num(r.inA) })}
                  </div>
                  <details>
                    <summary>{t('remedy.cables', { count: r.cables.length })}</summary>
                    <ul className="sizing-inputs">
                      {r.cables.map((c) => (
                        <li key={c.deviceId}>
                          {[
                            `${c.id} ${c.cableType ?? ''}`.trim(),
                            c.overLoad &&
                              t('remedy.cableIz', { iz: num(c.izA), n: num(c.circuits) }),
                            c.overDrop &&
                              t('remedy.cableDrop', {
                                pct: num(c.dropPct),
                                max: num(c.maxDropPct),
                              }),
                            c.kept && t('remedy.kept'),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </li>
                      ))}
                    </ul>
                  </details>
                </td>
                {REMEDY_KINDS.map((k) => option(r, k))}
                <td>
                  <input
                    type="radio"
                    name={`remedy-${r.key}`}
                    aria-label={t('remedy.keep')}
                    checked={!choices.has(r.key)}
                    onChange={() => setPicked(new Map(picked).set(r.key, null))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p data-testid="remedy-result" role="status">
        <strong>{t('remedy.result', { before: plan.before, after: plan.after.over })}</strong>{' '}
        {plan.after.overLed > 0 && t('remedy.resultLed', { count: plan.after.overLed })}
      </p>
      {splittable && <p className="hint">{t('remedy.splitHint')}</p>}
      {plan.split && (
        <p data-testid="remedy-length">
          {t('remedy.length', { diff: (diff > 0 ? '+' : '') + metres(diff) })}{' '}
          {lost > lostOf(cables) && t('remedy.lost', { count: lost, before: lostOf(cables) })}
        </p>
      )}
      {count > 0 && (
        <details>
          <summary>{t('remedy.changes', { count })}</summary>
          <ul data-testid="remedy-changes">
            {remedyLines(plan, t).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="hint">{t('remedy.check')}</p>
      <div className="buttons">
        <Action
          kind="primary"
          data-testid="remedy-apply"
          reason={count ? undefined : t('remedy.nothing')}
          onClick={() => {
            onClose();
            batch(plan.commands, t('remedy.undo'), batchContext(autoCtx, plan.manualCommands));
          }}
        >
          {t('remedy.apply')}
        </Action>
        <Action data-testid="remedy-discard" onClick={onClose}>
          {t('remedy.discard')}
        </Action>
      </div>
    </section>
  );
}
