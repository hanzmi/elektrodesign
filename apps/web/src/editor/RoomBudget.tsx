import { CalculatorRegular } from '@fluentui/react-icons';
import { Costing, Procurement } from './CostViews';
import { Invoices } from './Invoices';
import { Offers } from './OfferViews';
import { StatusBadge } from './StatusViews';
import { createPortal } from 'react-dom';
import { distance, lerp, resolveDevice } from '@ed/geometry';
import { writeXlsx } from '@ed/io';
import { downloadBytes, XLSX_MIME, projectFileName } from '../file';
import { useMemo, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { isCompany, setMaterialPrice, updateCostSettings, type Id } from '@ed/core';
import { actualCosts, entityBom, filterBom, lineCost, type BomLineSource } from '@ed/electrical';
import {
  bomFor,
  bomRow,
  budgetSheet,
  costSheet,
  roomComparison,
  roomLabels,
  roomSheet,
  vatNote,
} from '../bomView';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { useCableTable } from './routing';
import './wall-elevation.css';

/** Rozpočet celé stavby, místnosti (`id`), nebo položky jednoho prvku výkresu (`entityId`). */
export function RoomBudget({
  id,
  entityId,
  disabled,
}: {
  id?: Id;
  entityId?: Id;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <>
      <button
        disabled={disabled}
        className={id || entityId ? undefined : 'buildings-link'}
        data-testid={entityId ? 'entity-budget' : undefined}
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        {!id && !entityId && <CalculatorRegular aria-hidden />}
        {t(entityId ? 'budget.entity' : id ? 'budget.title' : 'budget.project')}
      </button>
      <dialog
        className="elevation budget"
        ref={ref}
        aria-label={t('budget.title')}
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => setOpen(false)}
      >
        {open && (
          <Budget
            id={entityId ? 'entity' : (id ?? 'all')}
            entityId={entityId}
            close={() => ref.current?.close()}
          />
        )}
      </dialog>
    </>
  );
}
const money = (cents: number) =>
  (cents / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
const TABS = [
  'summary',
  'materials',
  'labor',
  'costing',
  'offers',
  'procurement',
  'invoices',
] as const;
function Budget({
  id,
  entityId,
  close,
}: {
  id: Id | 'all' | 'entity';
  entityId: Id | undefined;
  close: () => void;
}) {
  const { t } = useTranslation();
  const [selectedTab, setTab] = useState<(typeof TABS)[number]>('summary');
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const company = isCompany(project);
  // nabídky zmizí i po kroku Zpět, který režim vrátí
  const tab = !company && selectedTab === 'offers' ? 'summary' : selectedTab;
  const [prices, setPrices] = useState(true);
  const [selectedScope, setScope] = useState<string>(id);
  const invoices = tab === 'invoices';
  /** Pohledy na celou stavbu bez tisku: balení, nabídky a faktury se po místnostech nedělí. */
  const whole = invoices || tab === 'costing' || tab === 'offers';
  const report = !whole && tab !== 'procurement';
  const scope =
    whole || (tab === 'procurement' && selectedScope === 'entity') ? 'all' : selectedScope;
  const { catalog, byCode } = useCatalog();
  const table = useCableTable();
  const [expanded, expand] = useState('');
  const bom = bomFor(project, catalog, table);
  const lines = useMemo(() => {
    if (scope === 'all') return bom.lines;
    if (scope === 'entity') return entityId ? entityBom(project, bom.lines, entityId) : [];
    return filterBom(bom.lines, (s) => (s.roomId ?? 'none') === scope);
  }, [bom, scope, project, entityId]);
  const roomNames = roomLabels(project, t);
  /** Místo zdroje ve výkresu: podlaží a body pro přiblížení; null = poloha není určena. */
  function placeOf({ at }: BomLineSource) {
    if (at.kind === 'device') {
      const device = project.devices[at.id];
      const pos = device && resolveDevice(project, device);
      return pos ? { floorId: device.floorId, points: [pos.pose], heightMm: pos.heightMm } : null;
    }
    const opening = at.kind === 'opening' ? project.openings[at.id] : undefined;
    const wall = project.walls[opening?.wallId ?? at.id];
    const a = wall && project.wallNodes[wall.startNode],
      b = wall && project.wallNodes[wall.endNode];
    if (!a || !b) return null;
    if (!opening) return { floorId: wall.floorId, points: [a, b], heightMm: null };
    const part = opening.offsetMm / (distance(a, b) || 1);
    return { floorId: wall.floorId, points: [lerp(a, b, part)], heightMm: null };
  }
  function sourceName({ at, label }: BomLineSource) {
    if (at.kind === 'device') {
      const device = project.devices[at.id];
      const item = device && byCode.get(device.catalogCode);
      return [label ?? device?.label, item?.name ?? device?.catalogCode]
        .filter(Boolean)
        .join(' · ');
    }
    if (at.kind === 'opening') {
      const o = project.openings[at.id]!;
      return [t(`openingKind.${o.kind}`), o.code, `${o.widthMm} × ${o.heightMm} mm`]
        .filter(Boolean)
        .join(' · ');
    }
    const wall = project.walls[at.id]!;
    const length = distance(project.wallNodes[wall.startNode]!, project.wallNodes[wall.endNode]!);
    return t('budget.wall', {
      type: t(`wallType.${wall.type}`).toLowerCase(),
      length: (Math.round(length) / 1000).toLocaleString('cs-CZ'),
    });
  }
  function show(source: BomLineSource, cable: boolean) {
    const place = placeOf(source);
    if (!place) return;
    close();
    const store = useProjectStore.getState();
    store.setMainView('plan');
    store.setFloor(place.floorId);
    store.setTool('select');
    store.select(source.at);
    if (cable) store.updateSettings({ showRoutes: true });
    store.requestFocus(place.points);
  }
  /** Zdrojem je kabel nebo drážka: ve výkresu se ukáže prvek, u kterého začíná. */
  const alongCable = (key: string) =>
    key.startsWith('cable:') || key === 'work:vertical' || key === 'work:horizontal';
  const statuses = useMemo(
    () =>
      new Map(
        actualCosts(
          project,
          bom.lines,
          scope === 'all' || scope === 'entity' ? null : scope,
        ).rows.map((r) => [r.key, r]),
      ),
    [project, bom, scope],
  );
  const all = lines.map((line) => bomRow(project, line, t));
  const labor = all.filter((r) => r.spec.group === 'work');
  const materials = all.filter((r) => r.spec.group !== 'work');
  const chases = labor.filter((r) => alongCable(r.key));
  const hasMasonry = materials.some((r) => r.trade === 'construction');
  const groups = [
    { key: 'materials', items: materials },
    { key: 'labor', items: labor },
  ] as const;
  const visible = groups.filter(
    (g) => g.items.length && (!report || tab === 'summary' || tab === g.key),
  );
  const rows = visible.flatMap((g) => g.items);
  const subtotal = (items: typeof rows) => items.reduce((sum, r) => sum + (r.cents ?? 0), 0);
  const title = t('budget.' + tab);
  const includeWork = tab !== 'materials' && labor.length > 0;

  const n = rows.filter((r) => r.price === null).length,
    m = rows.reduce((s, r) => s + r.missing, 0);
  const shownLines = lines.filter(
    (l) => tab === 'summary' || (l.spec.group === 'work') === (tab === 'labor'),
  );
  const issues = (code: (typeof bom.issues)[number]['code']) =>
    scope === 'all' ? bom.issues.filter((i) => i.code === code) : [];
  const invalid = issues('invalid');
  const issueNotes = (['noPlan', 'invalid', 'check'] as const).flatMap((code) => {
    const list = issues(code);
    if (!list.length || tab === 'labor') return [];
    const text = [...new Set(list.flatMap((i) => i.message ?? []))].join(' ');
    return [
      t(`budget.${code === 'noPlan' ? code : code + 'Plan'}`, { n: list.length }) +
        (text && ' · ' + text),
    ];
  });
  const label =
    roomNames.get(scope as Id) ??
    t(scope === 'all' ? 'budget.all' : scope === 'entity' ? 'budget.entityScope' : 'budget.none');
  const comparison =
    scope === 'all' && !invoices && rows.length ? roomComparison(project, shownLines, t) : null;
  const comparisonTable = comparison && (
    <table>
      <thead>
        <tr>
          <th>{t('budget.scope')}</th>
          <th>{t('budget.materials')}</th>
          <th>{t('budget.labor')}</th>
          <th>{t('budget.cost')}</th>
        </tr>
      </thead>
      <tbody>
        {comparison.rows.map((r) => (
          <tr key={r.id}>
            <td>{r.name}</td>
            <td>{money(r.material)}</td>
            <td>{money(r.work)}</td>
            <td>{money(r.total)}</td>
          </tr>
        ))}
        <tr>
          <td>{t('budget.checkSum')}</td>
          <td />
          <td />
          <td>{money(comparison.sumCents)}</td>
        </tr>
        <tr>
          <td>{t('budget.checkTotal')}</td>
          <td>{money(comparison.materialCents)}</td>
          <td>{money(comparison.workCents)}</td>
          <td>{money(comparison.totalCents)}</td>
        </tr>
        <tr>
          <td>{t('budget.checkRounding')}</td>
          <td />
          <td />
          <td>{money(comparison.roundingCents)}</td>
        </tr>
      </tbody>
    </table>
  );
  const checkText = t(comparison?.mismatched.length ? 'budget.checkBad' : 'budget.checkOk');
  const total = subtotal(rows);
  /** Plán pro faktury je náklad k nákupu včetně prořezu a balení. */
  const planned = invoices
    ? bom.lines.map((line, i) => ({ ...all[i]!, cents: lineCost(project, line).costCents }))
    : [];
  const caption = t(
    n || m || invalid.length
      ? 'budget.partial'
      : tab === 'labor'
        ? 'budget.workTotal'
        : includeWork
          ? 'budget.withWork'
          : 'budget.total',
  );
  const workSummary = t('budget.workSummary', {
    amount: money(labor.reduce((v, r) => v + (r.cents ?? 0), 0)),
    missing: labor.filter((r) => r.price === null).length,
  });
  function excel() {
    const bytes = writeXlsx(
      tab === 'costing'
        ? [costSheet(project, lines, t)]
        : [
            budgetSheet(title, rows, t, [
              [caption, null, null, null, null, total / 100],
              [project.name + ' · ' + label],
              [vatNote(project, t)],
              [t('budget.missing', { n, m })],
              ...issueNotes.map((note) => [note]),
              ...(includeWork ? [[workSummary], [t('budget.jobsNote')]] : []),
              ...(includeWork && chases.length ? [[t('budget.chaseNote')]] : []),
              ...(hasMasonry && tab !== 'labor' ? [[t('budget.masonryNote')]] : []),
              [t('budget.note')],
              [t('bom.note')],
            ]),
            ...(comparison ? [roomSheet(project, shownLines, t)] : []),
          ],
    );
    downloadBytes(
      bytes,
      projectFileName('rozpocet-' + title + '-' + label).replace(/\.edc$/, '.xlsx'),
      XLSX_MIME,
    );
  }
  return (
    <>
      <div className="elev-head">
        <strong>{t('budget.title')}</strong>
        <select
          disabled={whole}
          aria-label={t('budget.scope')}
          value={scope}
          onChange={(e) => {
            expand('');
            setScope(e.target.value);
          }}
        >
          <option value="all">{t('budget.all')}</option>
          {[...roomNames].map(([roomId, name]) => (
            <option key={roomId} value={roomId}>
              {name}
            </option>
          ))}
          <option value="none">{t('budget.none')}</option>
          {entityId && <option value="entity">{t('budget.entityScope')}</option>}
        </select>
        {report && (
          <button disabled={!rows.length} onClick={() => window.print()}>
            {t('budget.print')}
          </button>
        )}
        {(report || tab === 'costing') && (
          <button disabled={!rows.length} onClick={excel}>
            {t('budget.excel')}
          </button>
        )}
        <button onClick={close}>{t('link.close')}</button>
      </div>
      <div className="budget-mode">
        <div role="group" aria-label={t('budget.mode')}>
          {(['selfBuild', 'company'] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={company === (mode === 'company')}
              onClick={() => {
                if (company === (mode === 'company')) return;
                const priced =
                  Object.keys(project.materialPricesCzk ?? {}).length > 0 ||
                  project.catalogItems.length > 0;
                if (!priced || window.confirm(t('budget.modeConfirm.' + mode)))
                  dispatch(updateCostSettings({ mode }));
              }}
            >
              {t('budget.mode_' + mode)}
            </button>
          ))}
        </div>
        <span>{vatNote(project, t)}</span>
      </div>
      <div className="budget-tabs">
        <div role="group" aria-label={t('budget.view')}>
          {TABS.filter((key) => company || key !== 'offers').map((key) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key);
                expand('');
              }}
            >
              {t('budget.' + (key === 'costing' && !company ? 'costingSelf' : key))}
            </button>
          ))}
        </div>
        {report && (
          <label>
            <input type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} />
            {t('budget.printPrices')}
          </label>
        )}
      </div>
      {invoices ? (
        <Invoices
          rows={planned}
          rooms={roomNames}
          plan={planned.reduce((sum, r) => sum + (r.cents ?? 0), 0)}
          partial={!!(n || m || invalid.length || !rows.length)}
        />
      ) : tab === 'costing' ? (
        <Costing lines={bom.lines} />
      ) : tab === 'offers' ? (
        <Offers lines={bom.lines} />
      ) : tab === 'procurement' ? (
        <Procurement key={scope} lines={bom.lines} roomId={scope === 'all' ? null : scope} />
      ) : (
        <>
          {rows.length > 0 &&
            createPortal(
              <article className="budget-paper">
                <header>
                  <span>ElektroDesign · {new Date().toLocaleDateString('cs-CZ')}</span>
                  <h1>
                    {t('budget.report')} · {title}
                  </h1>
                  <p>
                    {project.name} · {label}
                  </p>
                </header>
                {visible.map((g) => (
                  <section key={g.key}>
                    <h2>{t('budget.' + g.key)}</h2>
                    <table>
                      <thead>
                        <tr>
                          <th>{t('budget.item')}</th>
                          <th>{t('budget.amount')}</th>
                          {prices && (
                            <>
                              <th>{t('budget.unit')}</th>
                              <th>{t('budget.cost')}</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {g.items.map((r) => (
                          <tr key={r.key}>
                            <td>
                              {r.name}
                              {r.missing > 0 && (
                                <div>
                                  {t(
                                    r.spec.group === 'device'
                                      ? 'bom.stripMissing'
                                      : 'bom.cableMissing',
                                  )}{' '}
                                  · {r.missing}
                                </div>
                              )}
                            </td>
                            <td>
                              {r.qty.toLocaleString('cs-CZ')} {r.unit}
                            </td>
                            {prices && (
                              <>
                                <td>{r.price === null ? '—' : money(Math.round(r.price * 100))}</td>
                                <td>{r.cost === null ? '—' : money(r.cost)}</td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {prices && visible.length > 1 && (
                      <p className="paper-subtotal">
                        {t('budget.subtotal')} · {money(subtotal(g.items))}
                      </p>
                    )}
                  </section>
                ))}
                {prices && (
                  <footer>
                    <strong>
                      {caption} · {money(total)}
                    </strong>
                    <p>{vatNote(project, t)}</p>
                    {(n > 0 || m > 0) && <p>{t('budget.missing', { n, m })}</p>}
                  </footer>
                )}
                {prices && comparison && (
                  <section>
                    <h2>{t('budget.check')}</h2>
                    {comparisonTable}
                    <p>{checkText}</p>
                  </section>
                )}
                {issueNotes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
                {hasMasonry && tab !== 'labor' && <p>{t('budget.masonryNote')}</p>}
                {includeWork && (
                  <p>
                    {t('budget.jobsNote')} {chases.length > 0 && t('budget.chaseNote')}
                  </p>
                )}
                <p>{t('bom.note')}</p>
              </article>,
              document.body,
            )}
          {!rows.length ? (
            <p>{t('budget.empty')}</p>
          ) : (
            <>
              <div className="budget-total">
                <strong>
                  {caption} · {money(total)}
                </strong>
                {(n > 0 || m > 0) && <span>{t('budget.missing', { n, m })}</span>}
              </div>
              {includeWork && (
                <p data-testid="work-summary">
                  {tab === 'summary' && (
                    <>
                      <strong>
                        {t('budget.materialSubtotal', { amount: money(subtotal(materials)) })} ·{' '}
                        {workSummary}
                      </strong>
                      <br />
                    </>
                  )}{' '}
                  {t('budget.jobsNote')} {chases.length > 0 && t('budget.chaseNote')}
                </p>
              )}
              {issueNotes.map((note) => (
                <p key={note} data-testid="bom-issue">
                  {note}
                </p>
              ))}
              {comparison && (
                <details data-testid="bom-check">
                  <summary>
                    {t('budget.check')} · {checkText}
                  </summary>
                  <div style={{ overflowX: 'auto' }}>{comparisonTable}</div>
                </details>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      {['item', 'amount', 'unit', 'cost'].map((k) => (
                        <th key={k}>{t('budget.' + k)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.key}>
                        <td>
                          {r.name}{' '}
                          {scope !== 'entity' && statuses.has(r.key) && (
                            <StatusBadge row={statuses.get(r.key)!} />
                          )}
                          <div className="budget-locations">
                            <button
                              className="linklike"
                              aria-expanded={expanded === r.key}
                              onClick={() => expand(expanded === r.key ? '' : r.key)}
                            >
                              {t(expanded === r.key ? 'budget.collapse' : 'budget.find')}
                            </button>
                            {expanded === r.key && (
                              <ol>
                                {r.sources.map((source) => {
                                  const place = placeOf(source);
                                  const device = source.at.kind === 'device';
                                  return (
                                    <li key={source.id + (source.label ?? '')}>
                                      <button
                                        disabled={!place}
                                        onClick={() => show(source, alongCable(r.key))}
                                      >
                                        <strong>
                                          {(source.roomId && roomNames.get(source.roomId)) ??
                                            [
                                              place && project.floors[place.floorId]?.name,
                                              t('budget.none'),
                                            ]
                                              .filter(Boolean)
                                              .join(' · ')}
                                        </strong>
                                        <span>{sourceName(source)}</span>
                                        <span>
                                          {source.qty.toLocaleString('cs-CZ', {
                                            maximumFractionDigits: 3,
                                          })}{' '}
                                          {r.unit}
                                        </span>
                                        <span>
                                          {!place
                                            ? t('budget.noPosition')
                                            : device &&
                                              t('budget.position', {
                                                x: Math.round(place.points[0]!.x),
                                                y: Math.round(place.points[0]!.y),
                                              })}
                                          {place?.heightMm != null &&
                                            ' · ' +
                                              t('budget.height', {
                                                n: Math.round(place.heightMm),
                                              })}
                                        </span>
                                        <b>
                                          {t(
                                            alongCable(r.key)
                                              ? 'budget.source'
                                              : r.spec.group === 'panel'
                                                ? 'budget.panel'
                                                : 'budget.show',
                                          )}
                                        </b>
                                      </button>
                                    </li>
                                  );
                                })}
                              </ol>
                            )}
                          </div>
                          {r.missing > 0 && (
                            <div>
                              {t(
                                r.spec.group === 'device' ? 'bom.stripMissing' : 'bom.cableMissing',
                              )}{' '}
                              · {r.missing}
                            </div>
                          )}
                        </td>
                        <td>
                          {r.qty.toLocaleString('cs-CZ')} {r.unit}
                        </td>
                        <td>
                          <Price
                            key={scope + ':' + r.price + ':' + r.own}
                            code={r.key}
                            name={r.name}
                            value={r.price}
                            own={r.own}
                            source={r.source}
                          />
                        </td>
                        <td>{r.cost === null ? '—' : money(r.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {hasMasonry && tab !== 'labor' && <p>{t('budget.masonryNote')}</p>}
          <p>{t('budget.note')}</p>
        </>
      )}
    </>
  );
}

function Price({
  code,
  name,
  value,
  own,
  source,
}: {
  code: string;
  name: string;
  value: number | null;
  own: boolean;
  source: 'own' | 'offer' | 'catalog' | null;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const initial = value === null ? '' : String(value).replace('.', ',');
  const [text, set] = useState(initial);
  const valid = text === '' || /^\d{1,9}([,.]\d{1,2})?$/.test(text);
  return (
    <>
      <input
        aria-label={name}
        inputMode="decimal"
        placeholder="—"
        value={text}
        aria-invalid={!valid}
        onChange={(e) => set(e.target.value.trim())}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={() => {
          if (!valid || text === initial) return;
          dispatch(
            setMaterialPrice({
              key: code,
              price: text === '' ? null : Number(text.replace(',', '.')),
            }),
          );
          if (!own && text === '') set(initial);
        }}
      />
      {!valid ? (
        <div role="alert">{t('budget.bad')}</div>
      ) : (
        source && <small>{t('budget.' + source)}</small>
      )}
    </>
  );
}
