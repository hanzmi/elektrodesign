import type { Id } from '@ed/core';
import {
  isExtraLowVoltage,
  ledChannelCount,
  planStripSwap,
  type StripSwapScope,
  STRIP_SWAP_SCOPES,
  stripSwapScopes,
} from '@ed/electrical';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { ProductChange } from './ProductChange';
import { ProductPickerButton } from './ProductPickerButton';

/** Výměna použitého LED pásku za jiný typ; co se odpojí nebo přesune, ukáže předem. */
export function StripSwap({
  deviceId,
  initial = '',
  onDone,
}: {
  deviceId: Id;
  initial?: string;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const { project: p, batch } = useProjectStore();
  const { catalog, byCode } = useCatalog();
  const [code, setCode] = useState(initial);
  const [picked, setScope] = useState<StripSwapScope | null>(null);
  const d = p.devices[deviceId];
  const itemOf = (c: string) => byCode.get(c) ?? null;
  const own = d ? itemOf(d.catalogCode) : null;

  const scopes = useMemo(
    () => stripSwapScopes(p, (c) => byCode.get(c) ?? null, deviceId),
    [p, deviceId, byCode],
  );

  if (!d || d.locked || own?.led?.role !== 'strip' || !isExtraLowVoltage(own)) return null;
  const strips = catalog.items.filter(
    (i) => i.led?.role === 'strip' && isExtraLowVoltage(i) && i.code !== d.catalogCode,
  );
  const next = strips.find((i) => i.code === code);
  // díly jednoho světla patří k sobě: samostatná výměna by je rozpojila
  const scope = picked ?? (scopes.light.length > 1 ? 'light' : 'one');
  const plan = next ? planStripSwap(p, itemOf, scopes[scope], next.code) : null;
  const name = (id: Id) => {
    const x = p.devices[id]!;
    return x.label || itemOf(x.catalogCode)?.name || x.catalogCode;
  };
  return (
    <div className="strip-swap" data-testid="strip-swap">
      <p className="hint" data-testid="strip-kind">
        {t('led.swap.now', { kind: t(`led.kind.${ledChannelCount(own)}`) })}
      </p>
      <ProductPickerButton
        place="strip"
        testId="strip-swap-to"
        title={t('picker.titleReplace', { label: name(d.id) })}
        limit={t('picker.limitStrip')}
        current={next?.code ?? d.catalogCode}
        accept={(r) => r.code === d.catalogCode || strips.some((i) => i.code === r.code)}
        action={(r) => ({
          label: t('picker.pickStrip'),
          reason: r.code === d.catalogCode ? t('picker.already') : undefined,
          effect: (
            <>
              <ProductChange code={d.catalogCode} next={r} />
              <p className="hint">{t('picker.pickStripEffect')}</p>
            </>
          ),
          run: () => setCode(r.code),
        })}
      >
        {t('led.swap.choose')}
      </ProductPickerButton>
      {next && (
        <p data-testid="strip-swap-next">
          <strong>
            {t(`led.kind.${ledChannelCount(next)}`)} · {next.name} · {next.led!.voltageV} V
          </strong>
        </p>
      )}
      {next && plan && (
        <>
          <label>
            {t('led.swap.scope')}
            <select
              data-testid="strip-swap-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as StripSwapScope)}
            >
              {STRIP_SWAP_SCOPES.filter((s) => s === 'one' || scopes[s].length > 1).map((s) => (
                <option key={s} value={s}>
                  {t(`led.swap.scopes.${s}`, { n: scopes[s].length })}
                </option>
              ))}
            </select>
          </label>
          {next.led!.voltageV !== own.led.voltageV && (
            <p className="hint warn">
              {t('led.swap.voltage', { from: own.led.voltageV, to: next.led!.voltageV })}
            </p>
          )}
          {plan.moved.length > 0 && (
            <p className="hint" data-testid="strip-swap-moved">
              {t('led.swap.moved', { names: plan.moved.map(name).join(', ') })}
            </p>
          )}
          {plan.dropped.length > 0 && (
            <div className="hint warn" data-testid="strip-swap-dropped">
              {t('led.swap.dropped')}
              <ul>
                {plan.dropped.map((x) => (
                  <li key={x.deviceId}>
                    {name(x.deviceId)}: {t(`link.refusal.${x.reason}`)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="hint warn" data-testid="strip-swap-pending">
            {t('led.swap.pending')}
          </p>
          <button
            type="button"
            data-testid="strip-swap-apply"
            onClick={() => {
              batch(plan.commands, t('led.swap.undo'));
              setCode('');
              setScope(null);
              onDone?.();
            }}
          >
            {t(plan.dropped.length ? 'led.swap.applyDrop' : 'led.swap.apply')}
          </button>
        </>
      )}
    </div>
  );
}
