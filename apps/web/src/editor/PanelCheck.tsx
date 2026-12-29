import type { Id } from '@ed/core';
import { type PanelWiring, loadReport, panelCheck, updateEnclosure } from '@ed/electrical';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { OptionalNumberField, TextField } from './fields';
import { useRoutingOptions } from './routing';

const num = (v: number | null, digits = 1) =>
  v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** „550 × 600 × 100“ → rozměry v mm; prázdné = nezadáno, undefined = nečitelné. */
export function parseDimensions(text: string): [number, number, number] | null | undefined {
  if (!text.trim()) return null;
  const v = text.split(/[x×*;]/i).map((s) => Number(s.replace(',', '.').replace(/mm|\s/g, '')));
  return v.length === 3 && v.every((n) => n > 0 && Number.isFinite(n))
    ? (v as [number, number, number])
    : undefined;
}

/** Kontrola skříně: volné místo v řadách, rozměry, ztrátový výkon, hřebeny a objednací čísla. */
export function PanelCheck({ panelId, wiring }: { panelId: Id; wiring: PanelWiring | null }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { itemOf } = useRoutingOptions();
  const r = useMemo(
    () => panelCheck(p, panelId, { loads: loadReport(p, { itemOf }), ...(wiring && { wiring }) }),
    [p, panelId, itemOf, wiring],
  );
  const e = p.panels[panelId]!.enclosure;
  const list = (labels: string[]) => labels.join(', ');
  const missing = (labels: string[]) =>
    labels.length > 0 && (
      <div className="meta">{t('panelCheck.missing', { list: list(labels) })}</div>
    );
  return (
    <section className="loads" data-testid="panel-check">
      <p className="hint">{t('panelCheck.note')}</p>
      <fieldset className="row" disabled={p.panels[panelId]!.locked}>
        <TextField
          label={t('panelCheck.dimensions')}
          value={e.dimensionsMm?.join(' × ') ?? ''}
          testId="check-dimensions"
          onCommit={(v) => {
            const dimensionsMm = parseDimensions(v);
            if (dimensionsMm !== undefined) dispatch(updateEnclosure({ panelId, dimensionsMm }));
          }}
        />
        <OptionalNumberField
          label={t('panelCheck.maxLoss')}
          value={e.maxLossW ?? null}
          testId="check-max-loss"
          above={0}
          locked={p.panels[panelId]!.locked ? t('field.panelLocked') : undefined}
          onCommit={(v) => {
            dispatch(updateEnclosure({ panelId, maxLossW: v }));
          }}
        />
        <OptionalNumberField
          label={t('panelCheck.maxRise')}
          value={e.maxRiseK ?? null}
          testId="check-max-rise"
          above={0}
          locked={p.panels[panelId]!.locked ? t('field.panelLocked') : undefined}
          onCommit={(v) => {
            dispatch(updateEnclosure({ panelId, maxRiseK: v }));
          }}
        />
      </fieldset>
      <div className="table-scroll">
        <table>
          <tbody>
            {r.dimensions.map((d) => (
              <tr key={d.axis} data-testid={`check-${d.axis}`} data-status={d.status}>
                <th>{t(`panelCheck.${d.axis}`)}</th>
                <td>
                  <strong className={`sizing-${d.status}`}>
                    {t(`panelCheck.status.${d.status}`)}
                  </strong>
                </td>
                <td>
                  {t('panelCheck.size', { need: num(d.needMm), have: num(d.haveMm) })}
                  {missing(d.missing)}
                </td>
              </tr>
            ))}
            <tr data-testid="check-loss" data-status={r.loss.status}>
              <th>{t('panelCheck.loss')}</th>
              <td>
                <strong className={`sizing-${r.loss.status}`}>
                  {t(`panelCheck.status.${r.loss.status}`)}
                </strong>
              </td>
              <td>
                {t(r.loss.missing.length ? 'panelCheck.lossPartial' : 'panelCheck.lossValue', {
                  load: num(r.loss.loadW),
                  rated: num(r.loss.ratedW),
                  max: num(r.loss.limitW),
                })}
                {r.loss.status === 'ok' && r.loss.riseK !== null && (
                  <div className="meta">{t('panelCheck.rise', { k: num(r.loss.riseK) })}</div>
                )}
                {missing(r.loss.missing)}
              </td>
            </tr>
            <tr data-testid="check-reserve">
              <th>{t('panelCheck.reserve')}</th>
              <td>
                <strong className={r.freeModules < r.reserveModules ? 'sizing-over' : 'sizing-ok'}>
                  {t(`panelCheck.status.${r.freeModules < r.reserveModules ? 'over' : 'ok'}`)}
                </strong>
              </td>
              <td>
                {t('panelCheck.free', { free: num(r.freeModules), need: num(r.reserveModules) })}
                {r.rows.map((x) => (
                  <div key={x.row} className="meta">
                    {t('panelCheck.row', { row: x.row + 1, used: num(x.used), free: num(x.free) })}
                  </div>
                ))}
                {r.accessoryModules > 0 && (
                  <div className="meta">
                    {t('panelCheck.accessories', { n: num(r.accessoryModules) })}
                  </div>
                )}
              </td>
            </tr>
            <tr data-testid="check-order" data-status={r.order.complete ? 'ok' : 'unknown'}>
              <th>{t('panelCheck.order')}</th>
              <td>
                <strong className={r.order.complete ? 'sizing-ok' : 'sizing-unknown'}>
                  {t(r.order.complete ? 'panelCheck.complete' : 'panelCheck.incomplete')}
                </strong>
              </td>
              <td>
                {!r.order.enclosure && <div className="meta">{t('panelCheck.noEnclosure')}</div>}
                {missing([...r.order.devices, ...r.order.accessories])}
              </td>
            </tr>
            {r.combs.map((c) => (
              <tr key={c.from} data-testid="check-comb">
                <th>{t('panelCheck.comb')}</th>
                <td>{c.from}</td>
                <td>
                  {t('panelCheck.combValue', { poles: c.poles ?? '?', n: num(c.modules) })}
                  <div className="meta">{list(c.to)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
