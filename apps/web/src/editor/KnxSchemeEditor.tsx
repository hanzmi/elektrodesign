import { SelectField } from './fields';
import {
  GROUP_ADDRESS_SCHEMES,
  type GroupAddressScheme,
  GA_AREAS,
  GA_ROLES,
  type KnxScheme,
  gaAreaOf,
  knxSchemeIssue,
} from '@ed/core';
import { knxSchemeOf, setGroupAddressScheme, setKnxScheme } from '@ed/electrical';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { NumberInput } from '../ui/number-field';

/** Struktura skupinových adres projektu: hlavní skupiny oblastí, střední skupiny a typy rolí. */
export function KnxSchemeEditor() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const saved = knxSchemeOf(p);
  const [draft, setDraft] = useState<KnxScheme>(saved);
  useEffect(() => setDraft(saved), [saved]);
  const edit = (change: (s: KnxScheme) => void) => {
    const next = structuredClone(draft);
    change(next);
    setDraft(next);
  };
  const issue = knxSchemeIssue(draft);
  const number = (label: string, value: number, max: number, set: (n: number) => void) => (
    <NumberInput
      live
      required
      integer
      label=""
      ariaLabel={label}
      min={0}
      max={max}
      value={value}
      onCommit={(v) => set(v ?? NaN)}
    />
  );
  const text = (label: string, value: string, set: (v: string) => void) => (
    <input aria-label={label} value={value} onChange={(e) => set(e.target.value)} />
  );
  return (
    <details className="knx-scheme" data-testid="knx-scheme">
      <summary>{t('knxScheme.title')}</summary>
      <p className="hint">{t('knxScheme.hint')}</p>
      <div className="table-scroll">
        <table className="knx-ga">
          <thead>
            <tr>
              <th>{t('knxScheme.main')}</th>
              <th>{t('knxScheme.middle')}</th>
              <th>{t('knxScheme.dpt')}</th>
              <th>{t('knxScheme.name')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                {number(
                  `${t('knxScheme.main')} ${saved.central.name}`,
                  draft.central.main,
                  31,
                  (n) => edit((s) => (s.central.main = n)),
                )}
              </td>
              <td />
              <td />
              <td>
                {text(`${t('knxScheme.name')} ${saved.central.name}`, draft.central.name, (v) =>
                  edit((s) => (s.central.name = v)),
                )}{' '}
                <span className="meta">{t('knxScheme.central')}</span>
              </td>
            </tr>
            {GA_AREAS.flatMap((area) => [
              <tr key={area}>
                <td>
                  {number(
                    `${t('knxScheme.main')} ${saved.areas[area].name}`,
                    draft.areas[area].main,
                    31,
                    (n) => edit((s) => (s.areas[area].main = n)),
                  )}
                </td>
                <td />
                <td />
                <td>
                  {text(
                    `${t('knxScheme.name')} ${saved.areas[area].name}`,
                    draft.areas[area].name,
                    (v) => edit((s) => (s.areas[area].name = v)),
                  )}
                </td>
              </tr>,
              ...GA_ROLES.filter((r) => gaAreaOf(r) === area).map((role) => {
                const name = `${saved.areas[area].name} ${saved.roles[role].name}`;
                return (
                  <tr key={role}>
                    <td />
                    <td>
                      {number(
                        `${t('knxScheme.middle')} ${name}`,
                        draft.roles[role].middle,
                        7,
                        (n) => edit((s) => (s.roles[role].middle = n)),
                      )}
                    </td>
                    <td>
                      {text(`${t('knxScheme.dpt')} ${name}`, draft.roles[role].dpt, (v) =>
                        edit((s) => (s.roles[role].dpt = v)),
                      )}
                    </td>
                    <td>
                      {text(`${t('knxScheme.name')} ${name}`, draft.roles[role].name, (v) =>
                        edit((s) => (s.roles[role].name = v)),
                      )}
                    </td>
                  </tr>
                );
              }),
            ])}
          </tbody>
        </table>
      </div>
      {issue && (
        <p className="error" role="alert">
          {issue}
        </p>
      )}
      <button
        data-testid="knx-scheme-save"
        disabled={issue !== null || JSON.stringify(draft) === JSON.stringify(saved)}
        onClick={() => dispatch(setKnxScheme({ scheme: draft }))}
      >
        {t('knxScheme.save')}
      </button>
    </details>
  );
}

export function KnxSchemeSelect() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  return (
    <SelectField
      label={t('knx.scheme')}
      value={p.groupAddressScheme}
      options={GROUP_ADDRESS_SCHEMES.map((s) => [s, t(`knx.schemeOpt.${s}`)])}
      onChange={(v) => dispatch(setGroupAddressScheme({ scheme: v as GroupAddressScheme }))}
    />
  );
}
