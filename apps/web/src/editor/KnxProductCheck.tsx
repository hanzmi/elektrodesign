import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import type { BusMemberRef } from '@ed/core';
import { type KnxElement, coverRoles, knxRoleTargets, knxSchemeOf } from '@ed/electrical';
import {
  type KnxObject,
  type KnxProductFile,
  type KnxProgram,
  KnxprodError,
  readKnxprod,
} from '@ed/io';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { SelectField } from './fields';

const memberOf = (t: KnxElement['target']): BusMemberRef =>
  t.kind === 'device'
    ? { kind: 'device', deviceId: t.deviceId }
    : { kind: 'panelDevice', panelDeviceId: t.panelDeviceId };

/**
 * Ověření výrobku z databáze ETS (.knxprod): jestli jeho komunikační objekty pokryjí role, které
 * od vybraného přístroje chce návrh. Do projektu nic neukládá.
 */
export function KnxProductCheck(props: { memberText: (ref: BusMemberRef) => string }) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const { byCode } = useCatalog();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<KnxProductFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [productId, setProductId] = useState('');
  const [programId, setProgramId] = useState('');
  const [targetKey, setTargetKey] = useState('');
  const targets = useMemo(
    () => (file ? knxRoleTargets(p, (c) => byCode.get(c) ?? null) : []),
    [file, p, byCode],
  );
  const errorText = (e: unknown) =>
    t(`knx.product.error.${e instanceof KnxprodError ? e.code : 'unknown'}`);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const next = readKnxprod(new Uint8Array(await f.arrayBuffer()));
      setFile(next);
      setProductId(next.products[0]!.id);
      setProgramId(next.products[0]!.programIds[0] ?? '');
    } catch (e) {
      setError(errorText(e));
    }
  };

  const product = file?.products.find((x) => x.id === productId);
  const program = useMemo((): KnxProgram | { error: unknown } | null => {
    if (!file || !programId) return null;
    try {
      return file.program(programId);
    } catch (error) {
      return { error };
    }
  }, [file, programId]);
  const target = targets.find((x) => x.key === targetKey) ?? targets[0];
  const objects = program && 'objects' in program ? program.objects : null;
  const scheme = knxSchemeOf(p);
  const objectText = (o: Pick<KnxObject, 'number' | 'name'>) => `${o.number} ${o.name}`.trim();

  return (
    <>
      <button data-testid="knx-product-open" onClick={() => input.current?.click()}>
        {t('knx.product.open')}
      </button>
      <input
        ref={input}
        type="file"
        accept=".knxprod"
        hidden
        data-testid="knx-product-input"
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {error && (
        <p className="error" role="alert" data-testid="knx-product-error">
          {error}
        </p>
      )}
      <Dialog open={file !== null} onOpenChange={(_, d) => !d.open && setFile(null)}>
        <DialogSurface className="knx-ets-dialog" data-testid="knx-product-dialog">
          {file && product && (
            <DialogBody>
              <DialogTitle>{t('knx.product.title')}</DialogTitle>
              <DialogContent>
                <p className="hint">{t('knx.product.hint')}</p>
                <SelectField
                  label={t('knx.product.product')}
                  value={productId}
                  options={file.products.map((x) => [
                    x.id,
                    [x.manufacturer, x.name, x.orderNumber].filter(Boolean).join(' · '),
                  ])}
                  onChange={(id) => {
                    setProductId(id);
                    setProgramId(file.products.find((x) => x.id === id)?.programIds[0] ?? '');
                  }}
                />
                {product.programIds.length > 1 && (
                  <SelectField
                    label={t('knx.product.program')}
                    value={programId}
                    options={product.programIds.map((id) => [id, id])}
                    onChange={setProgramId}
                  />
                )}
                <p className="meta" data-testid="knx-product-info">
                  {t('knx.product.current', { ma: product.busCurrentMa ?? '?' })}
                  {program && 'objects' in program && (
                    <>
                      {' · '}
                      {t('knx.product.app', {
                        name: program.name,
                        version: program.version ?? '?',
                        mask: program.mask,
                      })}
                    </>
                  )}
                </p>
                {!programId && <p className="hint">{t('knx.product.noProgram')}</p>}
                {program && 'error' in program && (
                  <p className="error" role="alert">
                    {errorText(program.error)}
                  </p>
                )}
                {objects &&
                  (target ? (
                    <>
                      <SelectField
                        label={t('knx.product.target')}
                        value={target.key}
                        options={targets.map((x) => [x.key, props.memberText(memberOf(x.target))])}
                        onChange={setTargetKey}
                      />
                      <table className="knx-ga" data-testid="knx-product-roles">
                        <thead>
                          <tr>
                            <th>{t('knx.product.role')}</th>
                            <th>{t('knx.product.needed')}</th>
                            <th>{t('knx.product.result')}</th>
                            <th>{t('knx.product.objects')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {coverRoles(p, target.roles, objects).map((r) => (
                            <tr key={r.role} data-role={r.role} data-match={r.match}>
                              <td>
                                {scheme.roles[r.role].name} <code>{r.dpt}</code>
                              </td>
                              <td>{r.needed}</td>
                              <td>
                                {t(`knx.product.match.${r.match}`)}
                                {r.tooFew && ` ${t('knx.product.tooFew')}`}
                              </td>
                              <td>
                                {r.objects.slice(0, 4).map(objectText).join(', ')}
                                {r.objects.length > 4 && ` +${r.objects.length - 4}`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  ) : (
                    <p className="hint">{t('knx.product.noTarget')}</p>
                  ))}
                {objects && (
                  <details>
                    <summary>{t('knx.product.all', { count: objects.length })}</summary>
                    <table className="knx-ga" data-testid="knx-product-objects">
                      <tbody>
                        {objects.map((o, i) => (
                          <tr key={i}>
                            <td>{objectText(o)}</td>
                            <td>{o.functionText}</td>
                            <td>
                              <code>{o.dpts.join(', ') || (o.bits ? `${o.bits} bit` : '?')}</code>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
              </DialogContent>
              <DialogActions>
                <button data-testid="knx-product-close" onClick={() => setFile(null)}>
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
