import {
  ArrowLeftRegular,
  CheckmarkCircleRegular,
  DismissRegular,
  ErrorCircleRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import { FINDING_AREAS, findingPlace } from '@ed/electrical';
import { roomChoices, roomFinder } from '@ed/geometry';
import type { Finding } from '@ed/rules';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { SideSheet } from '../ui/side-sheet';
import {
  type AreaFilter,
  type FindingNav,
  type FindingRow,
  type SeverityFilter,
  findingRows,
  groupFindings,
  openFinding,
  useFindingNav,
} from '../findingNav';
import { remedy } from '../findingText';
import { lastResult } from '../lastResult';
import { useProjectStore } from '../store';
import { Action, IconAction, Notice } from '../ui/controls';
import { NumberInput } from '../ui/number-field';
import { findingMessage } from './findingMessage';
import { QuickChecks } from './QuickChecks';
import { useFindingsState, useRoutingOptions } from './routing';

/** Tlačítko Kontroly v titulku: chyby a upozornění zvlášť, rady se nepočítají. */
export function FindingsToggle() {
  const { t } = useTranslation();
  const { findings, pending, ready } = useFindingsState();
  const open = useProjectStore((s) => s.findingsOpen);
  const setOpen = useProjectStore((s) => s.setFindingsOpen);
  const of = (severity: string) => findings.filter((f) => f.severity === severity).length;
  const [errors, warnings] = [of('error'), of('warning')];
  const text = ready ? t('findings.summary', { errors, warnings }) : t('findings.pending');
  return (
    <button
      className="findings-toggle"
      aria-pressed={open}
      aria-busy={pending}
      aria-label={`${t('findings.title')}: ${text}`}
      title={text}
      data-testid="findings-toggle"
      onClick={() => setOpen(!open)}
    >
      {t('findings.title')}
      {ready ? (
        <>
          {errors > 0 && (
            <span className="findings-count error">
              <ErrorCircleRegular aria-hidden />
              {errors}
            </span>
          )}
          {(warnings > 0 || !errors) && (
            <span className={`findings-count ${warnings ? 'warning' : ''}`}>
              {warnings > 0 && <WarningRegular aria-hidden />}
              {warnings}
            </span>
          )}
        </>
      ) : (
        <span className="findings-count">…</span>
      )}
    </button>
  );
}

/** Seznam i lišta počítají místa nápravy jen jednou. */
const rowsOf = lastResult(findingRows);

/** Nálezy v pořadí, ve kterém je ukazuje seznam. */
function useFindingList() {
  const p = useProjectStore((s) => s.project);
  const state = useFindingsState();
  const severity = useFindingNav((s) => s.severity);
  const area = useFindingNav((s) => s.area);
  const rows = rowsOf(p, state.findings);
  const groups = useMemo(() => groupFindings(rows, severity, area), [rows, severity, area]);
  return { ...state, rows, groups, flat: useMemo(() => groups.flatMap((g) => g.rows), [groups]) };
}

const useRuleTitle = () => {
  const { profile } = useRoutingOptions();
  return (id: string) => profile.rules.find((r) => r.id === id)?.title.cs ?? id;
};

export function FindingsPanel() {
  const open = useProjectStore((s) => s.findingsOpen);
  return open ? <FindingsList /> : null;
}

/** Nálezy, které vyřeší nový návrh tras. */
const REROUTE = new Set(['farFromRoute', 'routeUnused']);

/** Seznam nálezů s místem, vysvětlením a přechodem k nápravě. */
function FindingsList() {
  const { t } = useTranslation();
  const { rows, groups, flat, pending } = useFindingList();
  const p = useProjectStore((s) => s.project);
  const settings = useProjectStore((s) => s.settings);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  const setOpen = useProjectStore((s) => s.setFindingsOpen);
  const { severity, area, open, current } = useFindingNav();
  const { byCode } = useCatalog();
  const ruleTitle = useRuleTitle();
  const [gone, setGone] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const roomLabels = useMemo(
    () => new Map(roomChoices(p, t('room.unnamed')).map((r) => [r.id, r.label])),
    [p, t],
  );
  const find = useMemo(() => roomFinder(p), [p]);
  // návrat na stejné místo seznamu
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = useFindingNav.getState().scroll;
  }, []);

  const where = (f: Finding) => {
    const at = findingPlace(p, f, (code) => byCode.get(code) ?? null, find);
    return [
      at.object,
      at.roomId && roomLabels.get(at.roomId),
      at.floorId && p.floors[at.floorId]?.name,
      at.circuit && at.circuit !== at.object && t('findings.circuit', { label: at.circuit }),
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const toggle = (key: string, on: boolean) =>
    useFindingNav.setState((s) => ({
      open: on ? [...s.open.filter((k) => k !== key), key] : s.open.filter((k) => k !== key),
    }));
  const count = (part: (r: FindingRow) => boolean) => rows.filter(part).length;
  const inArea = (r: FindingRow) => area === 'all' || r.target?.area === area;
  const inSeverity = (r: FindingRow) => severity === 'all' || r.f.severity === severity;
  const filtered = severity !== 'all' || area !== 'all';
  let index = -1;

  const item = (row: FindingRow) => {
    const { f, target } = row;
    const at = ++index;
    const place = where(f);
    return (
      <button
        key={row.key}
        className={`finding ${f.severity}`}
        data-testid="finding"
        data-code={f.code}
        data-rule={f.ruleId}
        aria-current={current?.key === row.key || undefined}
        onClick={() => {
          setGone(false);
          useFindingNav.setState({ scroll: list.current?.scrollTop ?? 0 });
          if (!openFinding(row, at)) setGone(true);
        }}
      >
        <span className="finding-sev">{t(`findings.severity_${f.severity}`)}</span>
        <span className="finding-text">{findingMessage(t, f, ruleTitle)}</span>
        {place && <span className="finding-place">{place}</span>}
        {remedy(f.code) && <span className="finding-rule">{remedy(f.code)}</span>}
        <span className="finding-go">
          {target ? t(`findings.go.${target.area}`) : t('findings.goneShort')}
        </span>
      </button>
    );
  };
  const groupTitle = ({ f }: FindingRow) =>
    t([`findings.group.${f.code}`, `cable.finding.${f.code}`]);

  return (
    <SideSheet
      title={t('findings.title')}
      closeLabel={t('findings.close')}
      testId="findings-panel"
      closeTestId="findings-close"
      onClose={() => setOpen(false)}
    >
      <p className="findings-how" data-testid="findings-how">
        {t('findings.how', {
          errors: count((r) => r.f.severity === 'error'),
          warnings: count((r) => r.f.severity === 'warning'),
          infos: count((r) => r.f.severity === 'info'),
        })}
      </p>
      <div className="findings-filters">
        <select
          aria-label={t('findings.severityFilter')}
          data-testid="findings-severity"
          value={severity}
          onChange={(e) =>
            useFindingNav.setState({ severity: e.target.value as SeverityFilter, scroll: 0 })
          }
        >
          <option value="all">{t('findings.all', { count: count(inArea) })}</option>
          {(['error', 'warning', 'info'] as const).map((k) => (
            <option key={k} value={k}>
              {t(`findings.severity_${k}`)} ({count((r) => inArea(r) && r.f.severity === k)})
            </option>
          ))}
        </select>
        <select
          aria-label={t('findings.areaFilter')}
          data-testid="findings-area"
          value={area}
          onChange={(e) =>
            useFindingNav.setState({ area: e.target.value as AreaFilter, scroll: 0 })
          }
        >
          <option value="all">{t('findings.area.all')}</option>
          {FINDING_AREAS.map((k) => (
            <option key={k} value={k}>
              {t(`findings.area.${k}`)} ({count((r) => inSeverity(r) && r.target?.area === k)})
            </option>
          ))}
        </select>
      </div>
      <details className="findings-more">
        <summary>{t('findings.limits')}</summary>
        <NumberInput
          label={t('findings.ledReserve')}
          required
          min={0}
          max={99}
          value={settings.ledReservePct ?? 10}
          onCommit={(v) => v !== null && updateSettings({ ledReservePct: v })}
        />
        <NumberInput
          label={t('findings.maxRcd')}
          required
          integer
          min={1}
          max={100}
          value={settings.maxRcdCircuits ?? 6}
          onCommit={(v) => v !== null && updateSettings({ maxRcdCircuits: v })}
        />
        <small>{t('findings.limitsHint')}</small>
      </details>
      <QuickChecks />
      {pending && (
        <p className="hint" role="status">
          {t('findings.pending')}
        </p>
      )}
      {rows.some((r) => REROUTE.has(r.f.code)) && (
        <Notice kind="info">
          {t('findings.stale')}{' '}
          <Action
            small
            data-testid="findings-reroute"
            onClick={() => {
              setOpen(false);
              useProjectStore.getState().setAutoRouteOpen(true);
            }}
          >
            {t('findings.reroute')}
          </Action>
        </Notice>
      )}
      {gone && <Notice kind="info">{t('findings.gone')}</Notice>}
      {flat.length === 0 && !pending && (
        <p className="hint" data-testid="findings-empty">
          {t(filtered && rows.length ? 'findings.noneFiltered' : 'findings.none')}
        </p>
      )}
      <ul ref={list}>
        {groups.map(({ key, rows: same }) => (
          <li key={key}>
            {same.length === 1 ? (
              item(same[0]!)
            ) : (
              <details
                open={open.includes(key)}
                onToggle={(e) => toggle(key, e.currentTarget.open)}
                data-testid="finding-group"
              >
                <summary className={same[0]!.f.severity}>
                  {t(`findings.severity_${same[0]!.f.severity}`)} · {groupTitle(same[0]!)} (
                  {same.length})
                </summary>
                {same.map(item)}
              </details>
            )}
          </li>
        ))}
      </ul>
    </SideSheet>
  );
}

/** Kde uživatel v seznamu je, další nález a cesta zpět; po opravě to řekne. */
export function FindingsBar() {
  const current = useFindingNav((s) => s.current);
  const listed = useProjectStore((s) => s.findingsOpen);
  return current && !listed ? <CurrentFinding current={current} /> : null;
}

function CurrentFinding({ current }: { current: NonNullable<FindingNav['current']> }) {
  const { t } = useTranslation();
  const { rows, flat, pending } = useFindingList();
  const setOpen = useProjectStore((s) => s.setFindingsOpen);
  const ruleTitle = useRuleTitle();
  const at = flat.findIndex((r) => r.key === current.key);
  const solved = !pending && !rows.some((r) => r.key === current.key);
  const text = findingMessage(t, flat[at]?.f ?? current.f, ruleTitle);
  // po opravě je další nález na místě toho vyřešeného
  const here = at < 0 ? current.index : at;
  const next = at < 0 ? here : here + 1;
  /** Objekt mezitím smazaný přeskočí. */
  const go = (from: number, dir: 1 | -1) => {
    for (let i = from; flat[i]; i += dir) if (openFinding(flat[i]!, i)) return;
  };
  return (
    <div className="back-bar findings-bar" data-testid="findings-bar">
      <Action
        small
        kind="quiet"
        icon={<ArrowLeftRegular aria-hidden />}
        data-testid="findings-back"
        onClick={() => setOpen(true)}
      >
        {t('findings.back')}
      </Action>
      <span className="findings-bar-text" role="status" title={text}>
        <strong>
          {solved ? (
            <>
              <CheckmarkCircleRegular aria-hidden /> {t('findings.solved')}
            </>
          ) : (
            t('findings.position', { n: here + 1, of: flat.length })
          )}
        </strong>{' '}
        {text}
      </span>
      <Action
        small
        reason={flat[here - 1] ? undefined : t('findings.first')}
        data-testid="findings-prev"
        onClick={() => go(here - 1, -1)}
      >
        {t('findings.prev')}
      </Action>
      <Action
        small
        reason={flat[next] ? undefined : t('findings.last')}
        data-testid="findings-next"
        onClick={() => go(next, 1)}
      >
        {t('findings.next')}
      </Action>
      <IconAction
        small
        kind="quiet"
        label={t('findings.leave')}
        icon={<DismissRegular aria-hidden />}
        data-testid="findings-leave"
        onClick={() => useFindingNav.setState({ current: null })}
      />
    </div>
  );
}
