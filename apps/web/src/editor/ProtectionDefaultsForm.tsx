import {
  BREAKER_CURVES,
  PROTECTION_GROUPS,
  RCD_TYPES,
  SUGGESTED_PROTECTION,
  type BreakerCurve,
  type ProtectionDefaults,
  type ProtectionGroup,
  type RcdType,
} from '@ed/core';
import { setProtectionDefaults } from '@ed/electrical';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberField, OptionalNumberField, SelectField } from './fields';

/**
 * Výchozí jištění pro automatický návrh. Předvyplněné hodnoty se nepoužijí, dokud je uživatel
 * nepotvrdí; potvrzené jdou změnit nebo vypnout.
 */
export function ProtectionDefaultsForm() {
  const saved = useProjectStore((s) => s.project.protectionDefaults);
  // po uložení, zpět nebo vypnutí začne formulář od platných hodnot
  return <Form key={JSON.stringify(saved ?? null)} saved={saved} />;
}

function Form({ saved }: { saved: ProtectionDefaults | undefined }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [draft, setDraft] = useState(saved ?? SUGGESTED_PROTECTION);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const { breakers, rcd } = draft;
  const setBreaker = (
    g: ProtectionGroup,
    change: { ratedCurrentA?: number | null; characteristic?: BreakerCurve },
  ) => {
    const next = { ratedCurrentA: null, characteristic: 'B' as const, ...breakers[g], ...change };
    const { ratedCurrentA } = next;
    setDraft({
      ...draft,
      breakers: { ...breakers, [g]: ratedCurrentA === null ? null : { ...next, ratedCurrentA } },
    });
  };
  const setRcd = (change: Partial<NonNullable<ProtectionDefaults['rcd']>>) =>
    rcd && setDraft({ ...draft, rcd: { ...rcd, ...change } });

  return (
    <div className="protection-defaults" data-testid="protection-defaults">
      <p className="hint" data-testid="protection-state">
        {t(saved ? 'protectionDefaults.saved' : 'protectionDefaults.suggested')}
      </p>
      {PROTECTION_GROUPS.map((g) => (
        <div
          key={g}
          className="protection-row"
          role="group"
          aria-label={t(`protectionDefaults.group.${g}`)}
        >
          <OptionalNumberField
            label={`${t(`protectionDefaults.group.${g}`)} (A)`}
            value={breakers[g]?.ratedCurrentA ?? null}
            testId={`protection-${g}`}
            min={1}
            max={125}
            onCommit={(ratedCurrentA) => setBreaker(g, { ratedCurrentA })}
          />
          <SelectField
            label={t('panelDevice.characteristic')}
            value={breakers[g]?.characteristic ?? 'B'}
            options={BREAKER_CURVES.map((c) => [c, c])}
            onChange={(c) => setBreaker(g, { characteristic: c as BreakerCurve })}
          />
        </div>
      ))}
      <label className="check">
        <input
          type="checkbox"
          data-testid="protection-rcd"
          checked={rcd !== null}
          onChange={(e) =>
            setDraft({
              ...draft,
              rcd: e.target.checked ? (saved?.rcd ?? SUGGESTED_PROTECTION.rcd) : null,
            })
          }
        />
        {t('protectionDefaults.rcd')}
      </label>
      {rcd && (
        <>
          <div className="protection-row">
            <NumberField
              label={t('protectionDefaults.rcdA')}
              value={rcd.ratedCurrentA}
              min={1}
              max={125}
              onCommit={(ratedCurrentA) => setRcd({ ratedCurrentA })}
            />
            <NumberField
              label={t('protectionDefaults.residual')}
              value={rcd.residualMa}
              min={1}
              max={1000}
              onCommit={(residualMa) => setRcd({ residualMa })}
            />
          </div>
          <div className="protection-row">
            <SelectField
              label={t('panelDevice.rcdType')}
              value={rcd.type}
              options={RCD_TYPES.map((x) => [x, x])}
              onChange={(type) => setRcd({ type: type as RcdType })}
            />
            <NumberField
              label={t('protectionDefaults.maxCircuits')}
              value={rcd.maxCircuits}
              testId="protection-max-circuits"
              min={1}
              max={50}
              onCommit={(v) => setRcd({ maxCircuits: Math.round(v) })}
            />
          </div>
          <fieldset>
            <legend>{t('protectionDefaults.under')}</legend>
            {PROTECTION_GROUPS.map((g) => (
              <label key={g} className="check">
                <input
                  type="checkbox"
                  // zásuvky jsou pod chráničem vždy (pravidlo RCD.SOCKETS)
                  disabled={g === 'socket'}
                  checked={g === 'socket' || rcd.groups.includes(g)}
                  onChange={(e) =>
                    setRcd({
                      groups: PROTECTION_GROUPS.filter((x) =>
                        x === g ? e.target.checked : rcd.groups.includes(x),
                      ),
                    })
                  }
                />
                {t(`protectionDefaults.group.${g}`)}
              </label>
            ))}
          </fieldset>
        </>
      )}
      <label className="check">
        <input
          type="checkbox"
          data-testid="protection-spd"
          checked={draft.spd}
          onChange={(e) => setDraft({ ...draft, spd: e.target.checked })}
        />
        {t('protectionDefaults.spd')}
      </label>
      <p className="hint">{t('protectionDefaults.verify')}</p>
      <div className="protection-actions">
        <button
          className="primary"
          data-testid="protection-confirm"
          disabled={!dirty}
          onClick={() => dispatch(setProtectionDefaults({ defaults: draft }))}
        >
          {t(saved ? 'protectionDefaults.save' : 'protectionDefaults.confirm')}
        </button>
        {saved && (
          <button
            data-testid="protection-off"
            onClick={() => dispatch(setProtectionDefaults({ defaults: null }))}
          >
            {t('protectionDefaults.off')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Jištění v panelu návrhu; dokud ho nikdo nepotvrdil, je rozbalené. */
export function ProtectionSection() {
  const { t } = useTranslation();
  const missing = useProjectStore((s) => !s.project.protectionDefaults);
  return (
    <details open={missing}>
      <summary data-testid="protection-section">{t('protectionDefaults.title')}</summary>
      <ProtectionDefaultsForm />
    </details>
  );
}
