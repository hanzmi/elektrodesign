import { type BomTrade, TRADES } from '@ed/electrical';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProposalRecord } from './db';
import type { Comparison } from './mcpCompare';
import { PROPOSAL_STATUSES, listProposals } from './mcpHistory';

/** Dopad návrhu v číslech: nálezy, délka kabelů a náklady před ním a po něm. */
export function ComparisonTable({ before, after }: Comparison) {
  const { t } = useTranslation();
  const metres = (mm: number) =>
    (mm / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) + ' m';
  const czk = (n: number) =>
    n.toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
  const rows = [
    ['errors', before.findings.error, after.findings.error],
    ['warnings', before.findings.warning, after.findings.warning],
    ['cables', metres(before.cables.totalMm), metres(after.cables.totalMm)],
    ['unknown', before.cables.unknown, after.cables.unknown],
    ['material', czk(before.cost.materialCzk), czk(after.cost.materialCzk)],
    ['work', czk(before.cost.workCzk), czk(after.cost.workCzk)],
    ['unpriced', before.cost.unpriced, after.cost.unpriced],
  ] as const;
  return (
    <table data-testid="mcp-comparison" style={{ borderSpacing: '12px 2px', marginLeft: -12 }}>
      <thead>
        <tr>
          <th />
          <th style={{ textAlign: 'right' }}>{t('mcp.compare.before')}</th>
          <th style={{ textAlign: 'right' }}>{t('mcp.compare.after')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([key, a, b]) => (
          <tr key={key}>
            <th scope="row" style={{ textAlign: 'left', fontWeight: 400 }}>
              {t(`mcp.compare.${key}`)}
            </th>
            <td style={{ textAlign: 'right' }}>{a}</td>
            <td style={{ textAlign: 'right', fontWeight: a === b ? 400 : 700 }}>{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Výběr profesí, které smí návrhy měnit. */
export function TradePicker(props: {
  value: ReadonlySet<BomTrade>;
  onChange: (next: Set<BomTrade>) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset style={{ marginBottom: 12 }}>
      <legend>{t('mcp.trades.title')}</legend>
      {TRADES.map((trade) => (
        <label key={trade} style={{ marginRight: 12 }}>
          <input
            type="checkbox"
            checked={props.value.has(trade)}
            onChange={(e) => {
              const next = new Set(props.value);
              if (e.target.checked) next.add(trade);
              else next.delete(trade);
              props.onChange(next);
            }}
          />{' '}
          {t(`budget.trade.${trade}`)}
        </label>
      ))}
      <small style={{ display: 'block' }}>
        {t(props.value.size ? 'mcp.trades.hint' : 'mcp.trades.none')}
      </small>
    </fieldset>
  );
}

/** Historie návrhů otevřeného projektu. `version` se mění s každou změnou stavu návrhu. */
export function McpHistory({ projectId, version }: { projectId: string; version: unknown }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ProposalRecord[] | 'failed' | null>(null);
  useEffect(() => {
    if (!open) return;
    let current = true;
    listProposals(projectId).then(
      (list) => current && setRows(list),
      () => current && setRows('failed'),
    );
    return () => {
      current = false;
    };
  }, [open, projectId, version]);
  return (
    <details
      data-testid="mcp-history"
      style={{ marginTop: 12 }}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{t('mcp.history.title')}</summary>
      <p>{t('mcp.history.about')}</p>
      {rows === 'failed' ? (
        <p role="alert">{t('mcp.history.loadFailed')}</p>
      ) : rows?.length === 0 ? (
        <p>{t('mcp.history.empty')}</p>
      ) : (
        <ul style={{ maxHeight: 260, overflow: 'auto', overflowWrap: 'anywhere' }}>
          {rows?.map((r) => (
            <li key={r.proposalId} data-status={r.status}>
              <details>
                <summary>
                  {[
                    new Date(r.at).toLocaleString('cs-CZ'),
                    PROPOSAL_STATUSES.includes(r.status)
                      ? t(`mcp.history.status.${r.status}`)
                      : r.status,
                    r.undoOf ? t('mcp.history.undo') : r.tool,
                    r.trades.map((v) => t(`budget.trade.${v}`)).join(', '),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </summary>
                {r.private && <p>{t('mcp.history.private')}</p>}
                {r.lines.length > 0 && (
                  <ul>
                    {r.lines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                    {r.moreLines > 0 && <li>{t('mcp.history.more', { count: r.moreLines })}</li>}
                  </ul>
                )}
                {r.comparison && <ComparisonTable {...r.comparison} />}
              </details>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
