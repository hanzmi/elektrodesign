import { type Project, movePrice, setMaterialPrice, updateCostItem } from '@ed/core';
import {
  type BomLine,
  type BomLineSource,
  type FoundationPart,
  type ReportRow,
  foundationMarks,
  foundationReport,
  netOf,
  orphanPrices,
} from '@ed/electrical';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomRow } from '../bomView';
import { formatCzk } from '../budgetView';
import { XLSX_MIME, downloadBytes } from '../file';
import { REPORT_KINDS, factText, partName, reportKind } from '../foundationText';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { OptionalNumberField, SelectField } from './fields';

const fmt = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 3 });

import { FoundationSheets } from './FoundationSheets';
/** Výkaz základů: čisté množství, nákup, cena a po rozbalení odkud se vzaly. */
export function FoundationReport({ onShow }: { onShow: (part: FoundationPart) => void }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const report = useMemo(() => foundationReport(p), [p]);
  const [kind, setKind] = useState('');
  const [stage, setStage] = useState('');
  const picked = stage === '' ? null : stage === '-' ? 'none' : Number(stage);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!report.rows.length) return <p>{t('foundation.nothing')}</p>;
  const inStage = (s: BomLineSource) => !stage || String(s.part?.stage ?? '-') === stage;
  const rows = report.rows.filter(
    (x) =>
      (!kind || reportKind(x) === kind) &&
      (!onlyOpen || x.gaps.length > 0) &&
      x.line.sources.some((s) => inStage(s) && s.qty > 0),
  );
  return (
    <div data-testid="foundation-report">
      <div className="heat-fields">
        <SelectField
          label={t('foundation.report.kindFilter')}
          value={kind}
          options={[
            ['', t('foundation.report.all')],
            ...REPORT_KINDS.filter((k) => report.rows.some((x) => reportKind(x) === k)).map(
              (k): [string, string] => [k, t(`foundation.report.kind.${k}`)],
            ),
          ]}
          onChange={setKind}
          testId="report-kind"
        />
        {report.stages.length > 0 && (
          <SelectField
            label={t('foundation.report.stageFilter')}
            value={stage}
            options={[
              ['', t('foundation.report.all')],
              ...report.stages.map((n): [string, string] => [
                String(n),
                t('foundation.orders.stage', { n }),
              ]),
              ['-', t('foundation.blocks.pour.noStage')],
            ]}
            onChange={setStage}
            testId="report-stage"
          />
        )}
      </div>
      <label className="foundation-check">
        <input
          type="checkbox"
          data-testid="report-open"
          checked={onlyOpen}
          onChange={(e) => setOnlyOpen(e.target.checked)}
        />
        {t('foundation.report.onlyOpen')}
      </label>
      <p data-testid="report-total">
        <b>{t('foundation.report.material', { sum: formatCzk(report.materialCents) })}</b>
        {' · '}
        {t('foundation.report.work', { sum: formatCzk(report.workCents) })}
        {report.unpriced > 0 && (
          <small>
            <br />
            {t('foundation.report.unpriced', { n: report.unpriced })}
          </small>
        )}
        {report.open > 0 && (
          <small>
            <br />⚠ {t('foundation.report.openRows', { n: report.open })}
          </small>
        )}
      </p>
      <table className="ui-table foundation-report" data-testid="foundation-materials">
        <thead>
          <tr>
            <th>{t('budget.item')}</th>
            <th>{t('foundation.report.net')}</th>
            <th>{t('foundation.report.buy')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => {
            const { name, unit } = bomRow(p, x.line, t);
            const on = open === x.line.key;
            const missing = x.gaps.filter((g) => g !== 'price');
            return (
              <Fragment key={x.line.key}>
                <tr data-open={missing.length > 0}>
                  <td>
                    <button
                      type="button"
                      className="linklike"
                      aria-expanded={on}
                      data-testid="report-row"
                      onClick={() => setOpen(on ? null : x.line.key)}
                    >
                      {missing.length > 0 && '⚠ '}
                      {name}
                    </button>
                    <small>
                      {x.cost.costCents === null
                        ? t('foundation.report.noPrice')
                        : formatCzk(x.cost.costCents)}
                    </small>
                  </td>
                  <td>
                    {fmt(stage ? netOf(x.line, inStage) : x.line.qty)} {unit}
                  </td>
                  <td>{x.cost.work ? '' : `${fmt(x.cost.buyQty)} ${unit}`}</td>
                </tr>
                {on && (
                  <tr>
                    <td colSpan={3}>
                      <Detail row={x} unit={unit} p={p} onShow={onShow} keep={inStage} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <p>{t('foundation.report.empty')}</p>}
      <Orphans lines={report.rows.map((x) => x.line)} />
      <Order stage={picked} />
      <FoundationSheets stage={picked} />
      {stage && <p className="hint">{t('foundation.report.stageHint')}</p>}
    </div>
  );
}

/** Ruční ceny, jejichž řádek po změně výrobku zmizel. */
function Orphans({ lines }: { lines: BomLine[] }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const names = new Map(lines.map((l) => [l.key, bomRow(p, l, t).name]));
  // potrubí mimo uzemnění v tomto výkazu není, jeho ceny sem nepatří
  const list = orphanPrices(p, lines).filter((x) => !x.key.startsWith('pipe:') || x.to.length > 0);
  if (!list.length) return null;
  return (
    <details data-testid="orphan-prices">
      <summary>{t('foundation.report.orphans', { n: list.length })}</summary>
      <p className="hint">{t('foundation.report.orphansHint')}</p>
      {list.map((x) => {
        const to = x.to.find((k) => k === picked[x.key]) ?? x.to[0];
        return (
          <div key={x.key} className="heat-fields">
            <span>
              {x.name || t('foundation.unset')} · {fmt(x.priceCzk)} Kč
            </span>
            {to && (
              <>
                <SelectField
                  label={t('foundation.report.moveTo')}
                  value={to}
                  options={x.to.map((k): [string, string] => [k, names.get(k) ?? k])}
                  onChange={(k) => setPicked({ ...picked, [x.key]: k })}
                  testId="orphan-to"
                />
                <Action
                  small
                  data-testid="orphan-move"
                  onClick={() => dispatch(movePrice({ from: x.key, to }))}
                >
                  {t('foundation.report.movePrice')}
                </Action>
              </>
            )}
            <Action
              small
              kind="danger"
              onClick={() => dispatch(setMaterialPrice({ key: x.key, price: null }))}
            >
              {t('foundation.report.dropPrice')}
            </Action>
          </div>
        );
      })}
    </details>
  );
}

/** Nákupní sešit za etapu vybranou nad výkazem. */
function Order({ stage }: { stage: number | 'none' | null }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [prices, setPrices] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    try {
      const { foundationFileName, foundationWorkbook } = await import('../export/foundation-xlsx');
      const name = foundationFileName(p, t('foundation.sheet.fileName'), t);
      downloadBytes(foundationWorkbook(p, { stage, prices }, t), `${name}.xlsx`, XLSX_MIME);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div data-testid="foundation-purchase">
      <h5>{t('foundation.sheet.order')}</h5>
      <label className="foundation-check">
        <input
          type="checkbox"
          data-testid="order-prices"
          checked={prices}
          onChange={(e) => setPrices(e.target.checked)}
        />
        {t('foundation.sheet.withPrices')}
      </label>
      <Action small data-testid="order-xlsx" onClick={() => void save()}>
        {t('foundation.sheet.download')}
      </Action>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Detail({
  row: { line, cost, gaps, facts },
  unit,
  p,
  onShow,
  keep,
}: {
  row: ReportRow;
  unit: string;
  p: Project;
  onShow: (part: FoundationPart) => void;
  keep: (s: BomLineSource) => boolean;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  // stejná část na víc stěnách je v seznamu jednou
  const parts = new Map<string, { part: FoundationPart; label: string; qty: number }>();
  const marks = foundationMarks(p);
  for (const s of line.sources) {
    if (!s.part || !s.qty || !keep(s)) continue;
    const label = partName(p, s, marks, t);
    const key = [s.part.kind, s.part.id ?? s.at.id, s.part.stage, label].join('/');
    const old = parts.get(key);
    parts.set(key, { part: s.part, label, qty: (old?.qty ?? 0) + s.qty });
  }
  return (
    <div className="foundation-detail" data-testid="report-detail">
      {gaps.map((g) => (
        <p key={g}>⚠ {t(`foundation.report.gap.${g}`)}</p>
      ))}
      {!cost.work && (
        <p>
          {t(`foundation.report.from.${cost.buyFrom ?? 'none'}`, { pct: fmt(cost.wastePct ?? 0) })}
          {cost.packQty !== null &&
            ` ${t('foundation.report.pack', { n: fmt(cost.packQty), unit })}`}
        </p>
      )}
      {facts.length > 0 && (
        <ul data-testid="report-facts">
          {facts.map((f, i) => (
            <li key={i}>{factText(f, t)}</li>
          ))}
        </ul>
      )}
      <div className="heat-fields">
        <OptionalNumberField
          label={t('foundation.report.price', { unit })}
          min={0}
          value={cost.price}
          placeholder={t('foundation.unset')}
          testId="report-price"
          onCommit={(price) => dispatch(setMaterialPrice({ key: line.key, price }))}
        />
        {!cost.work && cost.buyFrom !== 'order' && (
          <OptionalNumberField
            label={t(
              cost.buyFrom === 'plan' ? 'foundation.report.reserve' : 'foundation.report.waste',
            )}
            min={0}
            max={100}
            value={p.costItems?.[line.key]?.wastePct ?? null}
            placeholder={cost.wastePct === null ? t('foundation.unset') : fmt(cost.wastePct)}
            testId="report-waste"
            onCommit={(wastePct) => dispatch(updateCostItem({ key: line.key, wastePct }))}
          />
        )}
      </div>
      <ul className="foundation-picks">
        {[...parts].map(([key, x]) => (
          <li key={key}>
            <Action small data-testid="report-source" onClick={() => onShow(x.part)}>
              {x.label} · {fmt(x.qty)} {unit}
            </Action>
          </li>
        ))}
      </ul>
    </div>
  );
}
