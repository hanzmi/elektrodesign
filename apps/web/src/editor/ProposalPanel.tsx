import { INSTALL_MODES, type InstallMode } from '@ed/core';
import {
  type ProposalChange,
  proposeWiring,
  setInstallMode,
  setRuleOverride,
} from '@ed/electrical';
import { loadBuiltinProfile, ruleParam } from '@ed/rules';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { autoCtx, ids, useProjectStore } from '../store';
import { warningText, wiringChangeText } from '../proposalText';
import { useCircuitLabels } from './circuit-labels';
import { OptionalNumberField, SelectField } from './fields';
import { ProtectionSection } from './ProtectionDefaultsForm';

/**
 * Návrh zapojení (M3b, obdoba „Auto-draw cables“): nastavení, souhrn, upozornění a změny proti
 * současnému stavu. Návrh se po každé změně projektu přepočítá; „Použít“ je jeden krok zpět.
 */
export function ProposalPanel() {
  const { t } = useTranslation();
  const {
    project: p,
    proposal,
    setProposal,
    setProposalOpen,
    setAutoRouteOpen,
    batch,
  } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const profile = useMemo(() => loadBuiltinProfile(p.rulesProfile), [p.rulesProfile]);

  useEffect(() => {
    if (proposal) return;
    setProposal(
      proposeWiring(p, {
        itemOf: (code) => byCode.get(code) ?? null,
        profile,
        ids,
        functionName: (f) => t(`link.function.${f}`),
      }),
    );
  }, [p, proposal, byCode, profile, setProposal, t]);

  const changeText = proposal ? wiringChangeText(p, proposal.preview, byCode, labels, t) : () => '';

  const counts = useMemo(() => {
    const ch = proposal?.changes ?? [];
    const n = (...kinds: ProposalChange['kind'][]) =>
      ch.filter((c) => kinds.includes(c.kind)).length;
    return {
      connect: n('connect'),
      add: n('addPanelDevice'),
      protection: n('protection'),
      phase: n('phase'),
      bus: n('addBusLine', 'busMember'),
      ga: n('groupAddress', 'removeGroupAddress'),
    };
  }, [proposal]);

  const phaseCounts = useMemo(() => {
    const out = { l1: 0, l2: 0, l3: 0 };
    for (const c of Object.values(proposal?.preview.circuits ?? {})) {
      if (c.phase === 'L1') out.l1++;
      if (c.phase === 'L2') out.l2++;
      if (c.phase === 'L3') out.l3++;
    }
    return out;
  }, [proposal]);

  return (
    <aside className="proposal-panel" data-testid="proposal-panel">
      <header>
        <h3>{t('autoRoute.unified')}</h3>
        <button className="linklike" onClick={() => setProposalOpen(false)}>
          {t('proposal.close')}
        </button>
      </header>
      <label className="check">
        <input type="checkbox" checked disabled />
        {t('autoRoute.wire')}
      </label>
      <label className="check">
        <input
          type="checkbox"
          data-testid="include-routes"
          checked={false}
          onChange={() => setAutoRouteOpen(true)}
        />
        {t('autoRoute.route')}
      </label>
      <p className="hint">{t('proposal.intro')}</p>
      <details open>
        <summary>{t('proposal.settings')}</summary>
        <WiringSettings />
      </details>
      <ProtectionSection />

      {proposal && (
        <>
          {proposal.warnings.length > 0 && (
            <ul className="proposal-warnings" data-testid="proposal-warnings">
              {proposal.warnings.map((w, i) => (
                <li key={i} data-code={w.code}>
                  {warningText(w, t)}
                </li>
              ))}
            </ul>
          )}
          {proposal.changes.length === 0 ? (
            <p className="hint" data-testid="proposal-none">
              {t('proposal.none')}
            </p>
          ) : (
            <>
              <p className="proposal-summary" data-testid="proposal-summary">
                {t('proposal.summary', counts)}
              </p>
              <p className="meta">{t('proposal.phaseLoad', phaseCounts)}</p>
              <p className="meta">{t('proposal.preview')}</p>
              <details>
                <summary>{t('proposal.changes', { count: proposal.changes.length })}</summary>
                <ul className="proposal-changes">
                  {proposal.changes.map((c, i) => (
                    <li key={i} data-kind={c.kind}>
                      {changeText(c)}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
          <div className="buttons">
            <button
              className="primary"
              data-testid="proposal-apply"
              disabled={proposal.commands.length === 0}
              onClick={() => {
                const cmds = proposal.commands;
                setProposalOpen(false);
                batch(cmds, t('proposal.undoLabel'), autoCtx);
              }}
            >
              {t('proposal.apply')}
            </button>
            <button onClick={() => setProposalOpen(false)}>{t('proposal.close')}</button>
          </div>
        </>
      )}
    </aside>
  );
}

export function WiringSettings() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const profile = useMemo(() => loadBuiltinProfile(p.rulesProfile), [p.rulesProfile]);
  const param = (ruleId: string, key: string) => ruleParam(profile, p.rulesOverrides, ruleId, key);
  const setBool = (ruleId: string, on: boolean) =>
    dispatch(setRuleOverride({ ruleId, key: 'required', value: on ? true : null }));
  return (
    <>
      <SelectField
        label={t('installMode.label')}
        value={p.installMode}
        testId="proposal-mode"
        options={INSTALL_MODES.map((m) => [m, t(`installMode.${m}`)])}
        onChange={(v) => dispatch(setInstallMode({ mode: v as InstallMode }))}
      />
      <OptionalNumberField
        label={t('proposal.maxSocket')}
        value={(param('CIRCUIT.MAX_OUTLETS_SOCKET', 'maxOutlets') as number | null) ?? null}
        testId="proposal-max-socket"
        onCommit={(v) =>
          dispatch(
            setRuleOverride({
              ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET',
              key: 'maxOutlets',
              value: v,
            }),
          )
        }
      />
      <OptionalNumberField
        label={t('proposal.maxLighting')}
        value={(param('CIRCUIT.MAX_OUTLETS_LIGHTING', 'maxOutlets') as number | null) ?? null}
        onCommit={(v) =>
          dispatch(
            setRuleOverride({
              ruleId: 'CIRCUIT.MAX_OUTLETS_LIGHTING',
              key: 'maxOutlets',
              value: v,
            }),
          )
        }
      />
      <label className="check">
        <input
          type="checkbox"
          checked={param('CIRCUIT.OWN_BATHROOM', 'required') === true}
          onChange={(e) => setBool('CIRCUIT.OWN_BATHROOM', e.target.checked)}
        />
        {t('proposal.ownBathroom')}
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={param('CIRCUIT.OWN_OUTDOOR', 'required') === true}
          onChange={(e) => setBool('CIRCUIT.OWN_OUTDOOR', e.target.checked)}
        />
        {t('proposal.ownOutdoor')}
      </label>
      <p className="hint">{t('proposal.ruleHint')}</p>
    </>
  );
}
