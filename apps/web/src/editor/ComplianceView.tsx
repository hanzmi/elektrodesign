import { type NormComplianceStatus, complianceMatrix } from '@ed/electrical';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFindingNav } from '../findingNav';
import { useProjectStore } from '../store';
import { useFindings, useRoutingOptions } from './routing';

const ORDER: NormComplianceStatus[] = [
  'violated',
  'incomplete',
  'unverified',
  'applied',
  'other',
  'notChecked',
];

/** Soulad s normami: norma → kontroly aplikace → stav v projektu, s veřejnými údaji o normě. */
export function ComplianceView() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { profile } = useRoutingOptions();
  const findings = useFindings();
  const [all, setAll] = useState(false);
  const m = useMemo(() => complianceMatrix(p, profile, findings), [p, profile, findings]);
  const rows = m.rows
    .filter((r) => all || r.status !== 'notChecked' || r.publicInfo)
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  // řádek pravidla, ke kterému vede nález z Kontrol
  const root = useRef<HTMLDivElement>(null);
  const rule = useFindingNav((s) => s.rule);
  useEffect(() => {
    const row =
      rule && root.current?.querySelector<HTMLElement>(`[data-rule="${CSS.escape(rule)}"]`);
    if (!row) return;
    row.closest('details')!.open = true;
    row.dataset.shown = '';
    row.scrollIntoView({ block: 'center' });
    return () => {
      delete row.dataset.shown;
    };
  }, [rule]);
  return (
    <div ref={root} data-testid="compliance">
      <p className="help-disclaimer">{t('help.compliance.intro')}</p>
      <div className="compliance-summary" data-testid="compliance-summary">
        {ORDER.map((s) => (
          <span key={s} className={`compliance-badge s-${s}`} data-status={s}>
            {t(`help.compliance.norm.${s}`)}: {m.summary[s]}
          </span>
        ))}
      </div>
      <label className="compliance-all">
        <input
          type="checkbox"
          data-testid="compliance-all"
          checked={all}
          onChange={(e) => setAll(e.target.checked)}
        />{' '}
        {t('help.compliance.showAll')}
      </label>
      {rows.map((r) => {
        const i = r.publicInfo;
        return (
          <details
            key={r.code}
            className="compliance-row"
            data-testid="compliance-row"
            data-code={r.code}
            data-status={r.status}
          >
            <summary>
              <span className={`compliance-badge s-${r.status}`}>
                {t(`help.compliance.norm.${r.status}`)}
              </span>{' '}
              <span className="help-code">{r.code}</span> {r.area}
            </summary>
            {r.rules.length > 0 ? (
              <table className="help-table">
                <tbody>
                  {r.rules.map((x) => (
                    <tr
                      key={x.id}
                      data-testid="compliance-rule"
                      data-rule={x.id}
                      data-status={x.status}
                    >
                      <td>
                        {x.title}
                        <div className="help-scope" data-testid="compliance-source">
                          {x.source.standard} ·{' '}
                          {x.source.clause
                            ? t('help.compliance.sourceClause', { clause: x.source.clause })
                            : t('help.compliance.sourceClauseMissing')}
                          {x.hasProjectOverrides && ` · ${t('help.compliance.projectOverride')}`}
                        </div>
                      </td>
                      <td className="compliance-rule-status">
                        {t(`help.compliance.rule.${x.status}`)}
                        {x.findings > 0 && ` (${x.findings})`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="help-scope">{t('help.compliance.noRules')}</p>
            )}
            {i ? (
              <div className="compliance-info" data-testid="compliance-info">
                <h5>{t('help.compliance.public')}</h5>
                <dl>
                  {i.edition && (
                    <>
                      <dt>{t('help.compliance.edition')}</dt>
                      <dd>
                        {i.edition}
                        {i.issued && ` (${i.issued})`}
                      </dd>
                    </>
                  )}
                  {i.effective && (
                    <>
                      <dt>{t('help.compliance.effective')}</dt>
                      <dd>{i.effective}</dd>
                    </>
                  )}
                  {i.replaces && (
                    <>
                      <dt>{t('help.compliance.replaces')}</dt>
                      <dd>{i.replaces}</dd>
                    </>
                  )}
                </dl>
                <ul className="help-list">
                  {i.summary.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                <p className="help-scope">
                  {t('help.compliance.sources')}{' '}
                  {i.sources.map((s, k) => (
                    <span key={s.url}>
                      {k > 0 && ', '}
                      <a href={s.url} target="_blank" rel="noreferrer noopener">
                        {s.label}
                      </a>
                    </span>
                  ))}
                  {' · '}
                  {t(`help.compliance.confidence.${i.confidence}`)} ·{' '}
                  {t('help.compliance.checkedAt', { date: i.checkedAt })}
                </p>
              </div>
            ) : (
              <p className="help-scope">{t('help.compliance.noPublic')}</p>
            )}
          </details>
        );
      })}
    </div>
  );
}
