import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import type { BusMemberRef, Id } from '@ed/core';
import { type KnxSyncChange, applyKnxSync, diffKnxproj, etsLinkGaps } from '@ed/electrical';
import { type EtsProject, KnxprojError, readKnxproj } from '@ed/io';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';

/**
 * Načtení projektu ETS (.knxproj) zpět (M8e): přehled rozdílů proti návrhu a převzetí
 * vybraných názvů a adres skupinových adres jedním příkazem (jedno zpět). Nic nezakládá.
 */
export function KnxEtsImport(props: { memberText: (ref: BusMemberRef) => string }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const input = useRef<HTMLInputElement>(null);
  const [ets, setEts] = useState<EtsProject | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Set<Id>>(new Set());
  const { byCode } = useCatalog();
  const plan = useMemo(() => (ets ? diffKnxproj(p, ets) : null), [p, ets]);
  const gaps = useMemo(
    () => (ets ? etsLinkGaps(p, (c) => byCode.get(c) ?? null, ets) : []),
    [p, ets, byCode],
  );

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      setEts(readKnxproj(new Uint8Array(await file.arrayBuffer())));
      setSkipped(new Set());
    } catch (e) {
      setError(t(e instanceof KnxprojError ? `knx.ets.error.${e.code}` : 'knx.ets.error.unknown'));
    }
  };

  const selected = plan?.changes.filter((c) => !skipped.has(c.id)) ?? [];
  const apply = () => {
    dispatch(
      applyKnxSync({
        changes: selected.map((c) => ({
          id: c.id,
          ...(c.toAddress !== undefined && { address: c.toAddress }),
          ...(c.toName !== undefined && { name: c.toName }),
        })),
      }),
    );
  };
  const changeText = (c: KnxSyncChange) =>
    [
      c.toAddress !== undefined && t('knx.ets.toAddress', { from: c.address, to: c.toAddress }),
      c.toName !== undefined && t('knx.ets.toName', { from: c.name || '–', to: c.toName }),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <>
      <button data-testid="knx-ets-open" onClick={() => input.current?.click()}>
        {t('knx.ets.open')}
      </button>
      <input
        ref={input}
        type="file"
        accept=".knxproj"
        hidden
        data-testid="knx-ets-input"
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {error && (
        <p className="error" role="alert" data-testid="knx-ets-error">
          {error}
        </p>
      )}
      <Dialog open={plan !== null} onOpenChange={(_, d) => !d.open && setEts(null)}>
        <DialogSurface className="knx-ets-dialog" data-testid="knx-ets-dialog">
          {plan && ets && (
            <DialogBody>
              <DialogTitle>
                {t('knx.ets.title', {
                  name: ets.name || '–',
                  version: ets.schema >= 21 ? 'ETS6' : 'ETS5',
                })}
              </DialogTitle>
              <DialogContent>
                <p className="hint">{t('knx.ets.hint')}</p>

                <h4>{t('knx.ets.changes', { count: plan.changes.length })}</h4>
                {plan.changes.length === 0 ? (
                  <p className="meta" data-testid="knx-ets-nochanges">
                    {t('knx.ets.noChanges')}
                  </p>
                ) : (
                  <ul className="knx-ets-list" data-testid="knx-ets-changes">
                    {plan.changes.map((c) => (
                      <li key={c.id}>
                        <label className="check">
                          <input
                            type="checkbox"
                            data-testid="knx-ets-change"
                            checked={!skipped.has(c.id)}
                            onChange={(e) => {
                              const next = new Set(skipped);
                              if (e.target.checked) next.delete(c.id);
                              else next.add(c.id);
                              setSkipped(next);
                            }}
                          />
                          <span>
                            <code>{c.address}</code> {changeText(c)}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                {plan.locked.length > 0 && (
                  <>
                    <h4>{t('knx.ets.locked')}</h4>
                    <ul className="knx-ets-list" data-testid="knx-ets-locked">
                      {plan.locked.map((c) => (
                        <li key={c.id}>
                          <code>{c.address}</code> {changeText(c)}
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {(plan.dptMismatch.length > 0 || ets.warnings.length > 0) && (
                  <>
                    <h4>{t('knx.ets.warnings')}</h4>
                    <ul className="proposal-warnings" data-testid="knx-ets-warnings">
                      {plan.dptMismatch.map((w) => (
                        <li key={w.id}>
                          {t('knx.ets.dpt', {
                            address: w.address,
                            ets: w.ets,
                            expected: w.expected,
                          })}
                        </li>
                      ))}
                      {ets.warnings.map((w, i) => (
                        <li key={`w${i}`}>{t(`knx.ets.warning.${w.code}`, { name: w.name })}</li>
                      ))}
                    </ul>
                  </>
                )}

                {plan.onlyEts.length > 0 && (
                  <>
                    <h4>{t('knx.ets.onlyEts', { count: plan.onlyEts.length })}</h4>
                    <ul className="knx-ets-list" data-testid="knx-ets-only-ets">
                      {plan.onlyEts.map((g) => (
                        <li key={g.address}>
                          <code>{g.address}</code> {g.name}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {plan.onlyOurs.length > 0 && (
                  <>
                    <h4>{t('knx.ets.onlyOurs', { count: plan.onlyOurs.length })}</h4>
                    <ul className="knx-ets-list" data-testid="knx-ets-only-ours">
                      {plan.onlyOurs.map((g) => (
                        <li key={g.id}>
                          <code>{g.address}</code> {g.name}
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {gaps.length > 0 && (
                  <>
                    <h4>{t('knx.ets.links')}</h4>
                    <ul className="knx-ets-list" data-testid="knx-ets-links">
                      {gaps.map((g) => (
                        <li key={g.physical}>
                          <code>{g.physical}</code> {props.memberText(g.ref)}:{' '}
                          {g.missing.length
                            ? t('knx.ets.linksMissing', {
                                linked: g.linked,
                                total: g.linked + g.missing.length,
                                missing: g.missing.join(', '),
                              })
                            : t('knx.ets.linksOk', { total: g.linked })}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {plan.devices.length > 0 && (
                  <>
                    <h4>{t('knx.ets.devices')}</h4>
                    <table className="knx-ga" data-testid="knx-ets-devices">
                      <thead>
                        <tr>
                          <th>{t('knx.ets.physical')}</th>
                          <th>{t('knx.ets.ours')}</th>
                          <th>{t('knx.ets.inEts')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {plan.devices.map((d) => (
                          <tr key={d.address}>
                            <td>
                              <code>{d.address}</code>
                            </td>
                            <td>{d.ours ? props.memberText(d.ours) : t('knx.ets.missing')}</td>
                            <td>
                              {d.ets
                                ? [d.ets.name, d.ets.room].filter(Boolean).join(' · ')
                                : t('knx.ets.missing')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
                {plan.linesOnlyEts.length > 0 && (
                  <p className="meta" data-testid="knx-ets-lines">
                    {t('knx.ets.linesOnlyEts', {
                      lines: plan.linesOnlyEts
                        .map((l) => `${l.area}.${l.line}${l.name ? ` ${l.name}` : ''}`)
                        .join(', '),
                    })}
                  </p>
                )}
              </DialogContent>
              <DialogActions>
                <button
                  data-testid="knx-ets-apply"
                  disabled={selected.length === 0}
                  onClick={() => {
                    apply();
                    setEts(null);
                  }}
                >
                  {t('knx.ets.apply', { count: selected.length })}
                </button>
                <button data-testid="knx-ets-close" onClick={() => setEts(null)}>
                  {t('knx.ets.close')}
                </button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>
    </>
  );
}
