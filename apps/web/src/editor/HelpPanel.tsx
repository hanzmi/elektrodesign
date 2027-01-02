import { normsOverview, rulesForNorm, searchNorms } from '@ed/rules';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFindingNav } from '../findingNav';
import { MOVED, functionById, functionRefusal, runFunction } from '../functions';
import { useQuickSearch } from '../QuickSearch';
import { SHORTCUTS } from '../shortcuts';
import { useProjectStore } from '../store';
import { ComplianceView } from './ComplianceView';
import { useRoutingOptions } from './routing';
import { Switcher } from '../ui/controls';
import { SideSheet } from '../ui/side-sheet';

/** Tlačítko „Nápověda“ v hlavičce ribbonu. */
export function HelpToggle() {
  const { t } = useTranslation();
  const open = useProjectStore((s) => s.helpOpen);
  const setOpen = useProjectStore((s) => s.setHelpOpen);
  return (
    <button
      className="findings-toggle help-toggle"
      aria-pressed={open}
      data-testid="help-toggle"
      onClick={() => setOpen(!open)}
    >
      {t('help.title')}
    </button>
  );
}

const TWIN_STEPS = ['open', 'surface', 'sun', 'walk', 'drawings', 'image', 'handover'] as const;
const TWIN_LIMITS = ['look', 'sun', 'roof', 'ifc', 'speed', 'old'] as const;
/** Nápověda: přehled norem pro elektro rozvody s hledáním a vazbou na pravidla kontrol. */
export function HelpPanel({ simple, disabled }: { simple: boolean; disabled: boolean }) {
  const search = useQuickSearch({ simple, disabled });
  const { t } = useTranslation();
  const open = useProjectStore((s) => s.helpOpen);
  const setOpen = useProjectStore((s) => s.setHelpOpen);
  const { profile } = useRoutingOptions();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'keys' | 'norms' | 'compliance' | 'twin' | 'moved'>('norms');
  // nález bez objektu vede na své pravidlo
  const rule = useFindingNav((s) => s.rule);
  useEffect(() => {
    if (rule) setTab('compliance');
  }, [rule]);
  const groups = useMemo(() => searchNorms(normsOverview, q), [q]);
  if (!open) return search.dialog;
  const o = normsOverview;
  return (
    <>
      {search.dialog}
      <SideSheet
        title={t(
          tab === 'keys' || tab === 'twin' || tab === 'moved'
            ? `help.tab.${tab}`
            : 'help.normsTitle',
        )}
        label={t('help.title')}
        closeLabel={t('help.close')}
        className="help-panel"
        testId="help-panel"
        onClose={() => setOpen(false)}
      >
        {search.trigger}
        <p className="help-renamed" data-testid="help-renamed">
          {t('help.renamed')}
        </p>
        <Switcher
          kind="tabs"
          label={t('help.title')}
          testId="help-tab-"
          value={tab}
          options={(['norms', 'compliance', 'twin', 'keys', 'moved'] as const).map(
            (k) => [k, t(`help.tab.${k}`)] as const,
          )}
          onChange={setTab}
        />
        {tab === 'twin' && (
          <div data-testid="help-twin">
            <h4>{t('help.twin.steps')}</h4>
            <ol>
              {TWIN_STEPS.map((k) => (
                <li key={k}>{t('help.twin.step.' + k)}</li>
              ))}
            </ol>
            <h4>{t('help.twin.limits')}</h4>
            <ul>
              {TWIN_LIMITS.map((k) => (
                <li key={k}>{t('help.twin.limit.' + k)}</li>
              ))}
            </ul>
          </div>
        )}
        {tab === 'moved' && <Moved simple={simple} />}
        {tab === 'keys' && (
          <div className="help-body" data-testid="help-keys">
            <p className="hint">{t('shortcut.intro')}</p>
            {SHORTCUTS.map((g) => (
              <section key={g.group}>
                <h4>{t(`shortcut.group.${g.group}`)}</h4>
                <table className="help-table shortcut-table">
                  <tbody>
                    {g.rows.map(([keys, action]) => (
                      <tr key={action}>
                        <td>
                          <kbd>{keys}</kbd>
                        </td>
                        <td>{t(`shortcut.${action}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        )}
        {tab === 'compliance' && (
          <div className="help-body">
            <ComplianceView />
          </div>
        )}
        {tab === 'norms' && (
          <div className="help-body">
            <p className="help-disclaimer">{o.disclaimer}</p>
            <input
              type="search"
              className="help-search"
              data-testid="help-search"
              aria-label={t('help.search')}
              placeholder={t('help.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {!q && (
              <section data-testid="help-priority">
                <h4>{t('help.priority')}</h4>
                <table className="help-table">
                  <tbody>
                    {o.priority.map((p) => (
                      <tr key={p.code}>
                        <td className={`help-prio p${p.priority}`}>{p.priority}</td>
                        <td className="help-code">{p.code}</td>
                        <td>{p.why}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {groups.length === 0 && <p className="hint">{t('help.noMatch')}</p>}
            {groups.map((g) => (
              <details key={g.id} open={q !== ''} data-testid="help-group" data-group={g.id}>
                <summary>
                  {g.title} <span className="help-count">{g.norms.length}</span>
                </summary>
                <table className="help-table">
                  <tbody>
                    {g.norms.map((n) => {
                      const rules = rulesForNorm(n.code, profile);
                      return (
                        <tr key={n.code} data-testid="help-norm" data-code={n.code}>
                          <td className="help-code">{n.code}</td>
                          <td>
                            <strong>{n.area}</strong>
                            {n.scope && <div className="help-scope">{n.scope}</div>}
                            {rules.length > 0 && (
                              <div className="help-rules" data-testid="help-norm-rules">
                                {t('help.rules')}{' '}
                                {rules.map((r) => (
                                  <span key={r.id} className="help-rule" title={r.id}>
                                    {r.title.cs}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {g.practice && (
                  <>
                    <h5>{t('help.practice')}</h5>
                    <ul className="help-list">
                      {g.practice.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </>
                )}
                {g.notes?.map((x) => (
                  <p key={x} className="help-note">
                    {x}
                  </p>
                ))}
              </details>
            ))}
            <section className="help-verify">
              <h4>{t('help.verify')}</h4>
              <ul className="help-list">
                {o.verifyAt.map((v) => (
                  <li key={v.url}>
                    <a href={v.url} target="_blank" rel="noreferrer noopener">
                      {v.label}
                    </a>
                  </li>
                ))}
              </ul>
              <p className="help-scope">{t('help.checklist')}</p>
              <ul className="help-list">
                {o.checklist.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </SideSheet>
    </>
  );
}

/** Kde najdu původní funkci: dřívější cesta, dnešní oblast a tlačítko, které ji otevře. */
function Moved({ simple }: { simple: boolean }) {
  const { t } = useTranslation();
  const floorId = useProjectStore((s) => s.floorId);
  return (
    <div className="help-body" data-testid="help-moved">
      <p className="hint">{t('help.moved.intro')}</p>
      <table className="help-table">
        <thead>
          <tr>
            <th>{t('help.moved.before')}</th>
            <th>{t('help.moved.now')}</th>
          </tr>
        </thead>
        <tbody>
          {MOVED.map(([key, id]) => {
            const x = functionById.get(id)!;
            const refusal = functionRefusal(x, { simple, floorId });
            const now = `${t(`search.area.${x.area}`)} → ${t(x.name)}`;
            return (
              <tr key={key}>
                <td>{t(`help.moved.${key}`)}</td>
                <td>
                  {refusal ? (
                    <>
                      {now}
                      <div className="help-scope">{t(refusal)}</div>
                    </>
                  ) : (
                    <button className="linklike" onClick={() => runFunction(id)}>
                      {now}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
