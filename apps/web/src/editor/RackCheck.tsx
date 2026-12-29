import type { Id } from '@ed/core';
import { rackCheck, updateRack } from '@ed/lowvoltage';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { exportSheetsPdf } from '../export/panel-docs';
import { exportPatchXlsx, patchListOf, rackSheets } from '../export/rack-docs';
import { useProjectStore } from '../store';
import { OptionalNumberField } from './fields';
import { useCableTable } from './routing';

const num = (v: number | null) =>
  v === null ? '—' : v.toLocaleString('cs-CZ', { maximumFractionDigits: 1 });

/** Kontrola racku: hloubka, teplo, UPS a doba zálohy. */
export function RackCheck({ rackId }: { rackId: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const r = useMemo(() => rackCheck(p, rackId, (c) => byCode.get(c) ?? null), [p, rackId, byCode]);
  const rows = [
    {
      key: 'depth',
      ...r.depth,
      text: t('rackCheck.depthValue', { need: num(r.depth.needMm), have: num(r.depth.haveMm) }),
    },
    {
      key: 'heat',
      ...r.heat,
      text: t('rackCheck.heatValue', {
        heat: num(r.heat.heatW),
        max: num(r.heat.maxW),
        poe: num(r.poeW),
      }),
    },
    ...(r.ups
      ? [
          {
            key: 'ups',
            ...r.ups,
            text: [
              t('rackCheck.upsValue', { load: num(r.ups.loadW), max: num(r.ups.maxW) }),
              r.ups.runtime
                ? t('rackCheck.runtime', {
                    minutes: num(r.ups.runtime.minutes),
                    load: num(r.ups.runtime.loadW),
                  })
                : t('rackCheck.runtimeUnknown'),
            ].join(' '),
          },
        ]
      : []),
  ];
  return (
    <section data-testid="rack-check">
      <h4>{t('rackCheck.title')}</h4>
      <p className="hint">{t('rackCheck.note')}</p>
      <div className="knx-line-fields">
        <OptionalNumberField
          label={t('rackCheck.maxHeat')}
          value={p.racks[rackId]!.maxHeatW ?? null}
          testId="rack-max-heat"
          onCommit={(maxHeatW) => dispatch(updateRack({ id: rackId, maxHeatW }))}
        />
      </div>
      <div className="table-scroll">
        <table>
          <tbody>
            {rows.map((x) => (
              <tr key={x.key} data-testid={`rack-check-${x.key}`} data-status={x.status}>
                <th>{t(`rackCheck.${x.key}`)}</th>
                <td>
                  <strong className={`sizing-${x.status}`}>
                    {t(`panelCheck.status.${x.status}`)}
                  </strong>
                </td>
                <td>
                  {x.text}
                  {x.missing.length > 0 && (
                    <div className="meta">
                      {t('panelCheck.missing', { list: x.missing.join(', ') })}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.needsShelf.length > 0 && (
        <p className="warn">{t('rackCheck.needsShelf', { list: r.needsShelf.join(', ') })}</p>
      )}
    </section>
  );
}

/** Patch list a štítky všech racků. */
export function RackDocs({ empty }: { empty?: string }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const { rows } = useCableTable();
  const [error, setError] = useState<string | null>(null);
  const list = useMemo(() => patchListOf(p, rows, byCode), [p, rows, byCode]);
  if (!list.rows.length && !list.links.length) return empty ? <em>{empty}</em> : null;
  return (
    <section className="knx-line">
      {!empty && <h3>{t('rackDocs.title')}</h3>}
      <div className="knx-line-fields">
        <button data-testid="rack-docs-xlsx" onClick={() => exportPatchXlsx(list, t)}>
          {t('rackDocs.xlsx')}
        </button>
        <button
          data-testid="rack-docs-pdf"
          onClick={() => {
            const name = t('rackDocs.fileName');
            setError(null);
            exportSheetsPdf(rackSheets(p, list, t), name, name).catch((e: Error) =>
              setError(e.message),
            );
          }}
        >
          {t('rackDocs.pdf')}
        </button>
      </div>
      {error && <p className="warn">{t('error.command', { message: error })}</p>}
    </section>
  );
}
