import {
  type ConnectionTarget,
  type ControlTarget,
  INSTALL_MODES,
  type Id,
  type InstallMode,
} from '@ed/core';
import {
  type ProposalChange,
  channelName,
  proposeWiring,
  setInstallMode,
  setRuleOverride,
  terminalLabel,
} from '@ed/electrical';
import { loadBuiltinProfile, ruleParam } from '@ed/rules';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { autoCtx, ids, useProjectStore } from '../store';
import { deviceCaption } from './ConnectPopover';
import { useCircuitLabels } from './circuit-labels';
import { OptionalNumberField, SelectField } from './fields';

/**
 * Návrh zapojení (M3b, obdoba „Auto-draw cables“): nastavení, souhrn, upozornění a změny proti
 * současnému stavu. Návrh se po každé změně projektu přepočítá; „Použít“ je jeden krok zpět.
 */
export function ProposalPanel() {
  const { t } = useTranslation();
  const { project: p, proposal, setProposal, setProposalOpen, dispatch, batch } = useProjectStore();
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

  const param = (ruleId: string, key: string) => ruleParam(profile, p.rulesOverrides, ruleId, key);
  const caption = (id: Id) => deviceCaption(p, id, byCode, labels);
  const pdLabel = (id: Id) => {
    const pd = p.panelDevices[id] ?? proposal?.preview.panelDevices[id];
    const panel = pd ? (p.panels[pd.panelId] ?? null) : null;
    return pd ? `${panel?.label ?? '?'}/${pd.label}` : '?';
  };
  const targetText = (to: ConnectionTarget | ControlTarget) => {
    if (to.kind === 'device') return caption(to.deviceId);
    if (!proposal) return '?';
    const label = terminalLabel(proposal.preview, {
      panelDeviceId: to.panelDeviceId,
      channel: to.channel,
    });
    // LED pásek zabírá kanál na každou barvu
    const more = 'more' in to && to.more ? to.more.map(channelName) : [];
    return [label, ...more].join('+');
  };

  const changeText = (c: ProposalChange): string => {
    switch (c.kind) {
      case 'connect':
        return c.from
          ? t('proposal.change.reconnect', {
              device: caption(c.deviceId),
              from: targetText(c.from),
              to: targetText(c.to),
            })
          : t('proposal.change.connect', { device: caption(c.deviceId), to: targetText(c.to) });
      case 'addPanelDevice':
        return t('proposal.change.addPanelDevice', {
          label: pdLabel(c.id),
          kind: c.channelType
            ? t(`panelDevice.channelType.${c.channelType}`)
            : t(`panelDevice.kind.${c.pdKind}`),
        });
      case 'supply':
        return t('proposal.change.supply', {
          label: pdLabel(c.panelDeviceId),
          supply: pdLabel(c.supplyId),
        });
      case 'removePanelDevice':
        return t('proposal.change.removePanelDevice', { label: c.label });
      case 'addControlLink':
      case 'removeControlLink':
        return t(`proposal.change.${c.kind}`, {
          controller: caption(c.controllerId),
          target: targetText(c.target),
        });
      case 'phase':
        return t('proposal.change.phase', { label: pdLabel(c.panelDeviceId), phase: c.phase });
      case 'addBusLine':
        return t('proposal.change.addBusLine', { address: `${c.area}.${c.line}` });
      case 'busMember': {
        const line = proposal?.preview.busLines[c.lineId];
        return t('proposal.change.busMember', {
          member:
            c.member.kind === 'device'
              ? caption(c.member.deviceId)
              : pdLabel(c.member.panelDeviceId),
          address: line ? `${line.area}.${line.line}.${c.index}` : `?.${c.index}`,
        });
      }
      case 'groupAddress':
        return t('proposal.change.groupAddress', { address: c.address, name: c.name });
      case 'removeGroupAddress':
        return t('proposal.change.removeGroupAddress', { address: c.address });
    }
  };

  const counts = useMemo(() => {
    const ch = proposal?.changes ?? [];
    const n = (...kinds: ProposalChange['kind'][]) =>
      ch.filter((c) => kinds.includes(c.kind)).length;
    return {
      connect: n('connect'),
      add: n('addPanelDevice'),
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

  const setBool = (ruleId: string, on: boolean) =>
    dispatch(setRuleOverride({ ruleId, key: 'required', value: on ? true : null }));

  return (
    <aside className="proposal-panel" data-testid="proposal-panel">
      <header>
        <h3>{t('proposal.title')}</h3>
        <button className="linklike" onClick={() => setProposalOpen(false)}>
          {t('proposal.close')}
        </button>
      </header>
      <p className="hint">{t('proposal.intro')}</p>
      <details open>
        <summary>{t('proposal.settings')}</summary>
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
      </details>

      {proposal && (
        <>
          {proposal.warnings.length > 0 && (
            <ul className="proposal-warnings" data-testid="proposal-warnings">
              {proposal.warnings.map((w, i) => (
                <li key={i} data-code={w.code}>
                  {t(`proposal.warning.${w.code}`, {
                    ...w.params,
                    kind: w.params['kind'] ? t(`proposal.kind.${w.params['kind']}`) : undefined,
                  })}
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
