import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { masonryQuantities, setMasonrySpec, ringTotals } from '@ed/geometry';
import { useProjectStore } from '../store';
import type { MasonrySpec } from '@ed/core';
import { OptionalNumberField } from './fields';
import { GROUPS } from './MasonryOrder';
import './ring-report.css';

const fmt = (x: number | null, unit: string) =>
  x === null ? '—' : x.toLocaleString('cs-CZ', { maximumFractionDigits: 3 }) + ' ' + unit;

const steelFields = [
  'ringBars',
  'cornerBars',
  'cornerLengthMm',
  'stirrupStepMm',
  'stirrupLengthMm',
  'barStockM',
  'barLapMm',
  'ringBarMm',
  'cornerDiameterMm',
  'stirrupMm',
] as const;
const sample: MasonrySpec = {
  ringBars: 4,
  cornerBars: 4,
  cornerLengthMm: 1200,
  stirrupStepMm: 250,
  stirrupLengthMm: 800,
};

export function RingReport() {
  const { t } = useTranslation();
  const { project: p, dispatch, batch, commandError } = useProjectStore();
  const [floor, setFloor] = useState('');
  const [demo, setDemo] = useState(false);
  const stored = masonryQuantities(p);
  const { rings, orders, issues } = demo
    ? masonryQuantities({
        ...p,
        masonrySpecs: Object.fromEntries(
          stored.orders.map((o) => [o.key, { ...sample, ...o.spec }]),
        ),
      })
    : stored;
  const rows = rings.filter((r) => !floor || r.floorId === floor);
  const total = ringTotals(rows);
  const groups = orders.filter((o) => rows.some((r) => r.key === o.key));
  const common = (field: (typeof steelFields)[number]) =>
    groups.every((o) => o.spec[field] === groups[0]!.spec[field]);
  const missing = groups.flatMap((o) => {
    const sub = ringTotals(rows.filter((r) => r.key === o.key));
    const fields = [
      sub.barsM === null && (!o.spec.ringBars ? 'počet podélných prutů' : 'platný přesah'),
      sub.cornerPieces === null ? 'počet prutů na roh' : sub.cornerM === null && 'délka L',
      sub.stirrups === null && 'rozteč třmínků',
      !o.spec.stirrupLengthMm && 'délka třmínku',
    ].filter(Boolean);
    return fields.length ? [o.block.name + ' – ' + fields.join(', ')] : [];
  });
  const warnings = issues.filter((i) => !floor || p.walls[i.wallId]?.floorId === floor);
  return (
    <div className="ring-body" data-testid="ring-page">
      <h2>Materiál na věnec</h2>
      {commandError && <p role="alert">{commandError}</p>}
      <label>
        Podlaží{' '}
        <select value={floor} onChange={(e) => setFloor(e.target.value)}>
          <option value="">Celá stavba</option>
          {p.floorOrder.map((id) => (
            <option key={id} value={id}>
              {p.floors[id]?.name}
            </option>
          ))}
        </select>
      </label>
      {!rows.length ? (
        <p>
          Ve výběru není uložený věnec. Vyberte stěnu v půdorysu, otevřete Zdivo a elektroinstalace,
          zvolte řadu věnce a uložte plán ke stěně.
        </p>
      ) : (
        <>
          <dl data-testid="ring-totals">
            {Object.entries({
              'Délka věnce': fmt(total.lengthM, 'm'),
              Beton: fmt(total.concreteM3, 'm³'),
              'Boční bednění ≈': fmt(total.formworkM2, 'm²'),
              'Podélná výztuž': fmt(total.barsM, 'm'),
              ['Rohové pruty · ' + total.corners + ' rohů']:
                fmt(total.cornerPieces, 'ks') + ' / ' + fmt(total.cornerM, 'm'),
              Třmínky: fmt(total.stirrups, 'ks') + ' / ' + fmt(total.stirrupsM, 'm'),
              'Ocel celkem': fmt(total.steelM, 'm'),
            }).map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {missing.length > 0 && (
            <div role="status">
              <strong>Pro výpočet oceli doplňte</strong>
              {missing.map((m, i) => (
                <div key={i}>{m}</div>
              ))}
            </div>
          )}
          {(demo || missing.length > 0) && (
            <button data-testid="ring-example" aria-pressed={demo} onClick={() => setDemo(!demo)}>
              {demo ? 'Zpět k údajům projektu' : 'Ukázat příklad výpočtu bez uložení'}
            </button>
          )}
          {demo && (
            <p className="warn">
              Pouze příklad. Za chybějící údaje jsou dosazeny 4 podélné pruty, 4 pruty L po 1,2 m na
              roh a třmínky délky 800 mm po 250 mm. Hodnoty se neukládají a neslouží k dimenzování.
            </p>
          )}
          {!demo && (
            <section className="knx-line">
              <h3>
                Výztuž ·{' '}
                {groups.length === 1
                  ? groups[0]!.block.name
                  : 'společné zadání pro všechny zobrazené typy zdiva'}
              </h3>
              <p>
                Vyplňte podle statického návrhu. Změna pole platí pro dané typy na všech podlažích.
                Délky L a třmínků zahrnují ohyby. Bez délky tyče a přesahu je výpočet bez přesahů.
              </p>
              <div className="ring-fields">
                {steelFields.map((name) => (
                  <OptionalNumberField
                    key={name}
                    testId={'steel-' + name}
                    label={t('masonryOrder.' + name) + (common(name) ? '' : ' · různé')}
                    value={common(name) ? (groups[0]!.spec[name] ?? null) : null}
                    onCommit={(value) => {
                      batch(
                        groups.map((o) => {
                          const spec = { ...o.spec };
                          delete spec[name];
                          return setMasonrySpec({
                            block: o.key,
                            spec: value === null ? spec : { ...spec, [name]: value },
                          });
                        }),
                        'Výztuž věnce',
                      );
                    }}
                  />
                ))}
              </div>
            </section>
          )}
          {orders.map(({ key, block, spec }) => {
            const parts = rows.filter((r) => r.key === key);
            if (!parts.length) return null;
            const subtotal = ringTotals(parts);
            return (
              <section key={key} className="knx-line">
                <h3>
                  {block.name} · {block.depth} mm · {fmt(subtotal.lengthM, 'm')}
                </h3>
                <div>
                  {fmt(subtotal.concreteM3, 'm³')} betonu · bednění {fmt(subtotal.formworkM2, 'm²')}{' '}
                  · podélně {fmt(subtotal.barsM, 'm')} · rohy {fmt(subtotal.cornerM, 'm')} · třmínky{' '}
                  {fmt(subtotal.stirrupsM, 'm')}
                </div>
                {!demo && (
                  <details>
                    <summary data-testid="ring-inputs">Rozměry, bednění a výztuž</summary>
                    <p>
                      Údaje platí pro tuto tvárnici na všech podlažích. Bez věncovek se počítají dvě
                      boční plochy. U profil má přednost a nahrazuje obě. Pro přesahy vyplňte délku
                      tyče i přesah.
                    </p>
                    <div className="ring-fields">
                      {GROUPS.ring.map((name) => (
                        <OptionalNumberField
                          key={name}
                          testId={'ring-' + name}
                          label={t('masonryOrder.' + name)}
                          value={spec[name] ?? null}
                          onCommit={(value) => {
                            const next = { ...spec };
                            delete next[name];
                            dispatch(
                              setMasonrySpec({
                                block: key,
                                spec: value === null ? next : { ...next, [name]: value },
                              }),
                            );
                          }}
                        />
                      ))}
                    </div>
                  </details>
                )}
                {spec.barStockM && spec.barLapMm && spec.barLapMm >= spec.barStockM * 1000 ? (
                  <p className="warn">Přesah musí být kratší než tyč.</p>
                ) : null}
                {subtotal.concreteM3 === null && (
                  <p className="warn">
                    Ověřte tloušťku věncovky, izolaci nebo průřez jádra U profilu.
                  </p>
                )}
                <details>
                  <summary>Průběžné stěny ({parts.length})</summary>
                  {parts.map((r, i) => (
                    <p key={r.wallId}>
                      {i + 1}. {p.floors[r.floorId]?.name} · {fmt(r.lengthM, 'm')} ×{' '}
                      {fmt(r.heightMm, 'mm')} · {fmt(r.concreteM3, 'm³')} ·{' '}
                      {fmt(r.formworkM2, 'm²')} · počet rohů {r.corners}
                    </p>
                  ))}
                </details>
              </section>
            );
          })}
          <p className="hint">
            Roh vzniká v místě, kde se ve stejné výšce potkají konce dvou různoběžných věnců.
            Započítá se jednou u širšího zdiva. T-spoje a křížení ověřte zvlášť. Bednění nezahrnuje
            čela, spodní plochy ani prořez. Jde o výkaz množství, dimenze musí určit statik.
          </p>
        </>
      )}
      {warnings.length > 0 && (
        <details>
          <summary>Stěny bez plánu a upozornění ({warnings.length})</summary>
          {warnings.map((v, i) => (
            <p key={i}>
              {p.floors[p.walls[v.wallId]!.floorId]?.name} · {v.wallId} ·{' '}
              {v.message ?? 'Chybí kladečský plán.'}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}
