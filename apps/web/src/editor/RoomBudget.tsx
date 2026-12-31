import { Costing, Decimal, Procurement } from './CostViews';
import { today } from './DiaryForm';
import { PriceImport } from './PriceImport';
import { Invoices } from './Invoices';
import { Offers } from './OfferViews';
import { StatusBadge } from './StatusViews';
import { createPortal } from 'react-dom';
import { distance, lerp, resolveDevice, resolveFloorRooms, roomPolygon } from '@ed/geometry';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isCompany,
  itemRecords,
  setPrices,
  updateCostItem,
  updateCostSettings,
  type Id,
} from '@ed/core';
import {
  actualCosts,
  isPriceOld,
  lineCost,
  workHours,
  type BomLine,
  type BomLineSource,
  type LinePrice,
} from '@ed/electrical';
import { bomFor, roomLabels, vatNote } from '../bomView';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { useCableTable } from './routing';
import './wall-elevation.css';
import { Action, Switcher } from '../ui/controls';
import { NumberInput } from '../ui/number-field';
import { WindowHead } from '../ui/window';
import { FilterBar, matches } from '../ui/filter';
import {
  alongCable,
  BUDGET_TABS,
  type BudgetTab,
  budgetView,
  downloadBudget,
  downloadPricing,
  formatCzk as money,
} from '../budgetView';
import {
  filterBudget,
  openArea,
  PRICE_FILTERS,
  showFromArea,
  showFoundationPart,
  useNavStore,
} from '../navigate';
import { shortDay } from './siteText';

export function Budget({
  id,
  tab: startTab,
  entityId,
  item,
  invoiceId,
  modal,
  onPlace,
  dirty,
  onDirty,
}: {
  /** Místnost, `all`, `none` (společné) nebo `entity`. */
  id: string;
  entityId: Id | undefined;
  tab?: BudgetTab | undefined;
  /** Položka nebo doklad, kvůli kterým se okno otevřelo. */
  item?: string | undefined;
  invoiceId?: Id | undefined;
  /** Okno nad výkresem; návrat z výkresu ho otevře znovu jako okno. */
  modal?: boolean;
  /** Zvolená část a rozsah, aby se k nim šlo vrátit. */
  onPlace?: (at: { tab: BudgetTab; scope: string }) => void;
  /** Rozepsaný formulář dokladu nebo nabídky. */
  dirty: boolean;
  onDirty: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const [selectedTab, setTab] = useState<BudgetTab>(startTab ?? 'summary');
  const { query, price } = useNavStore((s) => s.budget);
  const project = useProjectStore((s) => s.project);
  const company = isCompany(project);
  // nabídky zmizí i po kroku Zpět, který režim vrátí
  const tab = !company && selectedTab === 'offers' ? 'summary' : selectedTab;
  const [prices, setPrices] = useState(true);
  const [focus, setFocus] = useState(invoiceId);
  /** Načítání ceníku nahradí tabulku; číslo = kolik cen se naposledy uložilo. */
  const [importing, setImporting] = useState(false);
  const [saved, setSaved] = useState(0);
  const [selectedScope, setScope] = useState<string>(id);
  const invoices = tab === 'invoices';
  /** Pohledy na celou stavbu bez tisku: balení, nabídky a faktury se po místnostech nedělí. */
  const whole = invoices || tab === 'costing' || tab === 'offers';
  const report = !whole && tab !== 'procurement';
  const scope =
    whole || (tab === 'procurement' && selectedScope === 'entity') ? 'all' : selectedScope;
  const { catalog, byCode } = useCatalog();
  const table = useCableTable();
  const [expanded, expand] = useState(item ?? '');
  const bom = bomFor(project, catalog, table);
  const view = useMemo(
    () => budgetView(project, bom, { tab, scope, entityId }, t),
    [project, bom, tab, scope, entityId, t],
  );
  const { visible, rows, materials, total, comparison, caption, label, title } = view;
  const { hasMasonry, includeWork, chases, issueNotes, workSummary, subtotal } = view;
  const [n, m] = [view.unpriced, view.unmeasured];
  const records = useMemo(() => itemRecords(project), [project]);
  const shown = rows.filter(
    (r) =>
      r.key === expanded ||
      (matches(query, r.name) &&
        (price === 'all' ||
          (price === 'missing'
            ? r.price === null
            : price === 'old'
              ? isPriceOld(r.info, today())
              : r.source === 'own'))),
  );
  const filtering = !!query.trim() || price !== 'all';
  const body = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (item)
      body.current
        ?.querySelector(`[data-item="${CSS.escape(item)}"]`)
        ?.scrollIntoView({ block: 'center' });
  }, [item]);
  const selectTab = (next: BudgetTab) => {
    if (dirty && !window.confirm(t('budget.leaveForm'))) return;
    onDirty(false);
    setImporting(false);
    setSaved(0);
    setTab(next);
    onPlace?.({ tab: next, scope: selectedScope });
    expand('');
  };
  const roomNames = roomLabels(project, t);
  /** Místo zdroje ve výkresu: podlaží a body pro přiblížení; null = poloha není určena. */
  function placeOf({ at }: BomLineSource) {
    if (at.kind === 'device') {
      const device = project.devices[at.id];
      const pos = device && resolveDevice(project, device);
      return pos ? { floorId: device.floorId, points: [pos.pose], heightMm: pos.heightMm } : null;
    }
    if (at.kind === 'room') {
      const room = project.rooms[at.id];
      const points = room && roomPolygon(project, room.floorId, room.id);
      return points ? { floorId: room.floorId, points, heightMm: null } : null;
    }
    if (at.kind === 'floor') {
      const points = resolveFloorRooms(project, at.id).outlines.flat();
      return points.length ? { floorId: at.id, points, heightMm: null } : null;
    }
    if (at.kind === 'unit') {
      const u = project.units[at.id];
      return u ? { floorId: u.floorId, points: [u], heightMm: null } : null;
    }
    if (at.kind === 'routeEdge') {
      const e = project.routeEdges[at.id];
      const a = e && project.routeNodes[e.a];
      const b = e && project.routeNodes[e.b];
      return a && b ? { floorId: a.floorId, points: [a, b], heightMm: null } : null;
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
  function sourceName({ at, label, part }: BomLineSource) {
    if (part && part.kind !== 'earthing')
      return [t(`foundation.report.part.${part.kind}`), label].filter(Boolean).join(' · ');
    if (at.kind === 'device') {
      const device = project.devices[at.id];
      const item = device && byCode.get(device.catalogCode);
      return [label ?? device?.label, item?.name ?? device?.catalogCode]
        .filter(Boolean)
        .join(' · ');
    }
    if (at.kind === 'room') return t(`roomType.${project.rooms[at.id]!.type}`);
    if (at.kind === 'floor') return project.floors[at.id]!.name;
    if (at.kind === 'unit') {
      const u = project.units[at.id]!;
      return [t(`services.kind.${u.kind}`), u.name].filter(Boolean).join(' · ');
    }
    if (at.kind === 'routeEdge')
      return project.routes[project.routeEdges[at.id]!.routeId]?.label ?? '';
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
  function show(source: BomLineSource, key: string) {
    const back = {
      ...{ kind: 'budget' as const, tab, scope, entityId, item: key },
      ...(modal && { modal }),
    };
    if (source.part && source.part.kind !== 'earthing') {
      showFoundationPart(source.part, back);
      return;
    }
    const place = placeOf(source);
    if (!place) return;
    if (alongCable(key)) useProjectStore.getState().updateSettings({ showRoutes: true });
    // podlaží se v půdorysu nevybírá, stačí na něj přejít
    const at = source.at.kind === 'floor' ? null : { kind: source.at.kind, id: source.at.id };
    showFromArea(at, place.floorId, place.points, back);
  }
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
  /** Plán pro faktury je náklad k nákupu včetně prořezu a balení. */
  const planned = invoices
    ? bom.lines.map((line, i) => ({ ...view.all[i]!, cents: lineCost(project, line).costCents }))
    : [];
  /** Doklady a zápisy deníku k položce. */
  const linksOf = (key: string) => {
    const found = records.get(key);
    if (!found) return null;
    return (
      <div className="budget-records" data-mcp-private="">
        {found.invoices.map((i) => (
          <button
            key={i.id}
            className="linklike"
            data-testid="item-invoice"
            onClick={() => {
              setFocus(i.id);
              selectTab('invoices');
            }}
          >
            {t('budget.bill', { number: i.number })}
          </button>
        ))}
        {found.entries.map((e) => (
          <button
            key={e.id}
            className="linklike"
            data-testid="item-entry"
            onClick={() => openArea({ kind: 'site', entryId: e.id })}
          >
            {t('budget.entry', { date: shortDay(e.date) })}
          </button>
        ))}
      </div>
    );
  };
  return (
    <>
      <WindowHead>
        <select
          disabled={whole || importing}
          aria-label={t('budget.scope')}
          value={scope}
          onChange={(e) => {
            expand('');
            setScope(e.target.value);
            onPlace?.({ tab, scope: e.target.value });
            if (e.target.value !== 'entity') filterBudget({ scope: e.target.value });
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
        {report && !importing && (
          <>
            <Action
              data-testid="price-import-open"
              disabled={!bom.lines.length}
              onClick={() => {
                setSaved(0);
                setImporting(true);
              }}
            >
              {t('priceImport.open')}
            </Action>
            <Action
              data-testid="price-template"
              hint={t('priceImport.templateHint')}
              disabled={!bom.lines.length}
              onClick={() => downloadPricing(project, bom, t)}
            >
              {t('priceImport.template')}
            </Action>
          </>
        )}
        {report && !importing && (
          <Action disabled={!rows.length} onClick={() => window.print()}>
            {t('budget.print')}
          </Action>
        )}
        {(report || tab === 'costing') && !importing && (
          <Action disabled={!rows.length} onClick={() => downloadBudget(project, view, t)}>
            {t('budget.excel')}
          </Action>
        )}
      </WindowHead>
      <div className="budget-mode">
        <span>{vatNote(project, t)}</span>
      </div>
      <div className="budget-tabs">
        <Switcher
          label={t('budget.view')}
          value={tab}
          options={BUDGET_TABS.filter((key) => company || key !== 'offers').map(
            (key) =>
              [key, t('budget.' + (key === 'costing' && !company ? 'costingSelf' : key))] as const,
          )}
          // faktury mají v MCP zvláštní souhlas, klient ovládání editoru je nevidí
          secret={['invoices']}
          onChange={selectTab}
        />
        {report && !importing && (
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
          partial={view.incomplete || !rows.length}
          focus={focus}
          onDirty={onDirty}
          onItem={(key) => {
            setScope('all');
            setTab('summary');
            expand(key);
          }}
        />
      ) : tab === 'costing' ? (
        <Costing lines={bom.lines} />
      ) : tab === 'offers' ? (
        <Offers lines={bom.lines} onDirty={onDirty} />
      ) : tab === 'procurement' ? (
        <Procurement key={scope} lines={bom.lines} roomId={scope === 'all' ? null : scope} />
      ) : importing ? (
        <PriceImport
          lines={bom.lines}
          onDirty={onDirty}
          onDone={(n) => {
            setImporting(false);
            setSaved(n);
          }}
        />
      ) : (
        <>
          {saved > 0 && (
            <p role="status" className="hint" data-testid="price-saved">
              {t('priceImport.saved', { n: saved })}
            </p>
          )}
          {tab === 'labor' && rows.length > 0 && <WorkRate lines={view.shownLines} />}
          {rows.length > 0 &&
            createPortal(
              <article className="budget-paper">
                <header>
                  <span>Stavonaut · {new Date().toLocaleDateString('cs-CZ')}</span>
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
              <FilterBar
                label={t('budget.search')}
                hint={t('budget.searchHint')}
                testId="budget-search"
                query={query}
                onQuery={(q) => filterBudget({ query: q })}
                shown={shown.length}
                total={rows.length}
              >
                <Switcher
                  label={t('budget.priceFilter')}
                  testId="budget-price-"
                  value={price}
                  options={PRICE_FILTERS.map((x) => [x, t(`budget.prices.${x}`)] as const)}
                  onChange={(x) => filterBudget({ price: x })}
                />
              </FilterBar>
              {filtering && (
                <p className="hint" data-testid="budget-filtered">
                  {t('budget.filtered', { amount: money(subtotal(shown)) })}
                </p>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      {[
                        'item',
                        'amount',
                        ...(tab === 'labor' ? ['minutes'] : []),
                        'unit',
                        'cost',
                      ].map((k) => (
                        <th key={k}>{t('budget.' + k)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody ref={body}>
                    {shown.map((r) => (
                      <tr
                        key={r.key}
                        data-item={r.key}
                        data-shown={r.key === item ? '' : undefined}
                      >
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
                                    <li
                                      key={[
                                        source.id,
                                        source.label,
                                        JSON.stringify(source.part),
                                      ].join()}
                                    >
                                      <button
                                        disabled={!place && !source.part}
                                        onClick={() => show(source, r.key)}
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
                          {linksOf(r.key)}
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
                        {tab === 'labor' && (
                          <td>
                            <Decimal
                              label={t('budget.minutesFor', { name: r.name, unit: r.unit })}
                              value={project.costItems?.[r.key]?.minutes}
                              max={1e5}
                              commit={(minutes) =>
                                useProjectStore
                                  .getState()
                                  .dispatch(updateCostItem({ key: r.key, minutes }))
                              }
                            />
                          </td>
                        )}
                        <td>
                          <Price
                            key={scope + ':' + r.price + ':' + r.own}
                            code={r.key}
                            name={r.name}
                            value={r.price}
                            source={r.source}
                            info={r.info}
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
  source,
  info,
}: {
  code: string;
  name: string;
  value: number | null;
  source: LinePrice['source'];
  info: LinePrice['info'];
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  return (
    <>
      <NumberInput
        label=""
        ariaLabel={name}
        unit="Kč"
        placeholder="—"
        min={0}
        max={999_999_999}
        value={value}
        onCommit={(price) =>
          dispatch(setPrices({ rows: [{ key: code, price }], date: today(), source: '' }))
        }
      />
      {source && (
        <small>
          {[t('budget.' + source), info?.source, info && shortDay(info.date)]
            .filter(Boolean)
            .join(' · ')}
        </small>
      )}
      {isPriceOld(info, today()) && <small className="price-old">{t('budget.priceOld')}</small>}
    </>
  );
}

/** Hodinová sazba a odhad času ze zadané pracnosti. */
function WorkRate({ lines }: { lines: readonly BomLine[] }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const { hours, missing } = workHours(project, lines);
  return (
    <div className="work-rate">
      <label>
        {t('budget.workRate')}
        <Decimal
          label={t('budget.workRate')}
          value={project.costSettings?.workRateCzk}
          commit={(workRateCzk) => dispatch(updateCostSettings({ workRateCzk }))}
        />
      </label>
      <p data-testid="work-hours">
        {t('budget.workHours', {
          hours: hours.toLocaleString('cs-CZ', { maximumFractionDigits: 1 }),
          missing,
        })}{' '}
        {t('budget.workRateNote')}
      </p>
    </div>
  );
}
