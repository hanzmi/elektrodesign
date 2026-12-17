import { CalculatorRegular } from '@fluentui/react-icons';
import { Invoices } from './Invoices';
import { createPortal } from 'react-dom';
import { resolveDevice } from '@ed/geometry';
import { writeXlsx } from '@ed/io';
import { downloadBytes, XLSX_MIME, projectFileName } from '../file';
import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { type Id, setMaterialPrice } from '@ed/core';
import { FUSE_TERMINAL, billOfMaterials, deviceInfos } from '@ed/electrical';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { useCableTable } from './routing';
import './wall-elevation.css';

export function RoomBudget({ id, disabled }: { id?: Id; disabled?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <>
      <button
        disabled={disabled}
        className={id ? undefined : 'buildings-link'}
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        {!id && <CalculatorRegular aria-hidden />}
        {t(id ? 'budget.title' : 'budget.project')}
      </button>
      <dialog
        className="elevation budget"
        ref={ref}
        aria-label={t('budget.title')}
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => setOpen(false)}
      >
        {open && <Budget id={id ?? 'all'} close={() => ref.current?.close()} />}
      </dialog>
    </>
  );
}
const money = (cents: number) =>
  (cents / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
function Budget({ id, close }: { id: Id | 'all'; close: () => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'summary' | 'materials' | 'labor' | 'invoices'>('summary');
  const [prices, setPrices] = useState(true);
  const [selectedScope, setScope] = useState<string>(id);
  const invoices = tab === 'invoices';
  const scope = invoices ? 'all' : selectedScope;
  const project = useProjectStore((s) => s.project);
  const { catalog, byCode } = useCatalog();
  const table = useCableTable();
  const infos = deviceInfos(project, (c) => byCode.get(c) ?? null);
  const [expanded, expand] = useState('');
  const ids =
    scope === 'all'
      ? undefined
      : new Set([...infos.values()].filter((i) => (i.roomId ?? 'none') === scope).map((i) => i.id));
  const locations = new Map<string, Set<Id>>();
  const bom = billOfMaterials(project, catalog, undefined, table, ids, (key, deviceId) => {
    const group = locations.get(key) ?? new Set<Id>();
    group.add(deviceId);
    locations.set(key, group);
  });
  function showDevice(deviceId: Id, cable: boolean) {
    const device = project.devices[deviceId];
    if (!device) return;
    const pose = resolveDevice(project, device)?.pose;
    if (!pose) return;
    close();
    const store = useProjectStore.getState();
    store.setMainView('plan');
    store.setFloor(device.floorId);
    store.setTool('select');
    store.select({ kind: 'device', id: deviceId });
    if (cable) store.updateSettings({ showRoutes: true });
    store.requestFocus([pose]);
  }
  const metres = (key: string) =>
    key.startsWith('cable:') || key === 'work:vertical' || key === 'work:horizontal';
  function row(
    key: string,
    name: string,
    qty: number,
    base: number | null = null,
    missing = 0,
    strip = false,
  ) {
    const override = project.materialPricesCzk?.[key];
    const price = override ?? base;
    return {
      key,
      name,
      qty,
      price,
      own: override !== undefined,
      missing,
      /** Množství a cena v metrech (kabely, drážky, LED pásky). */
      metres: strip || metres(key),
      strip,
      cents: price === null ? null : Math.round(qty * Math.round(price * 100)),
    };
  }
  const work = ['vertical', 'horizontal'] as const;
  const chases = work.flatMap((axis) => {
    const key = 'work:' + axis;
    let mm = 0;
    const devices = new Set<Id>();
    for (const cable of table.rows) {
      if (ids && !ids.has(cable.deviceId)) continue;
      const len = cable.chases?.[axis] ?? 0;
      if (len > 0) {
        mm += len;
        devices.add(cable.deviceId);
      }
    }
    locations.set(key, devices);
    return Math.round(mm) ? [row(key, t('budget.' + axis), Math.round(mm) / 1000)] : [];
  });
  const jobs = new Map<string, { name: string; count: number }>();
  function addJob(kind: string, name: string, count: number, deviceId: Id) {
    const key = 'work:' + kind;
    const job = jobs.get(key) ?? { name, count: 0 };
    job.count += count;
    jobs.set(key, job);
    const group = locations.get(key) ?? new Set<Id>();
    group.add(deviceId);
    locations.set(key, group);
  }
  for (const { item, code } of bom.devices) {
    if (!item) continue;
    for (const id of locations.get('device:' + code) ?? []) {
      addJob(
        'mount:' + item.category,
        t('budget.mount', { name: t('catalog.category.' + item.category) }),
        1,
        id,
      );
      const d = project.devices[id]!;
      const wallId = resolveDevice(project, d)?.pose.wallId;
      if (
        d.mounting !== 'wall' ||
        !wallId ||
        (!item.boxType &&
          ![
            'socket',
            'socket400',
            'switch',
            'knxPushbutton',
            'dataOutlet',
            'tvOutlet',
            'fixedOutlet',
            'ezsKeypad',
          ].includes(item.category))
      )
        continue;
      const kind = project.walls[wallId]?.type === 'drywall' ? 'sdkHole' : 'hole';
      addJob(kind, t('budget.' + kind), item.frameSlots, id);
      addJob('installBox', t('budget.installBox'), item.frameSlots, id);
    }
  }
  for (const cable of table.rows) {
    if (cable.penetrations && (!ids || ids.has(cable.deviceId)))
      addJob('penetration', t('budget.penetration'), cable.penetrations, cable.deviceId);
  }
  const labor = [...chases, ...Array.from(jobs, ([key, job]) => row(key, job.name, job.count))];
  const materials = [
    ...bom.devices.map((r) =>
      row(
        'device:' + r.code,
        [r.item?.name, r.code].filter(Boolean).join(' · '),
        r.lengthM ?? r.count,
        r.item?.priceCzk ?? null,
        r.missingLength,
        r.lengthM !== null,
      ),
    ),
    ...bom.frames.map((r) =>
      row(
        'frame:' + JSON.stringify([r.slots, r.orientation, r.manufacturer, r.series]),
        [t('budget.frame'), r.slots + '×', t(`assembly.${r.orientation}`), r.manufacturer, r.series]
          .filter(Boolean)
          .join(' '),
        r.count,
      ),
    ),
    ...bom.boxes.map((r) =>
      row(
        'box:' + JSON.stringify(r.boxType),
        t('bom.box') + ' ' + (r.boxType ?? t('bom.unknown')),
        r.count,
      ),
    ),
    ...bom.panelDevices.map(({ labels, count, ...spec }) =>
      row(
        'panel:' + JSON.stringify(spec),
        [
          spec.fuseTerminal
            ? t(
                (spec.ratedCurrentA ?? 0) > FUSE_TERMINAL.maxA
                  ? 'bom.fuseTerminalOver'
                  : 'bom.fuseTerminal',
              )
            : t(`panelDevice.kind.${spec.kind}`),
          spec.characteristic,
          spec.ratedCurrentA == null ? null : spec.ratedCurrentA + ' A',
          spec.poles == null ? null : spec.poles + 'P',
          spec.residualMa == null ? null : spec.residualMa + ' mA',
          spec.rcdType,
          spec.channels == null ? null : spec.channels + '×',
          spec.channelType ? t(`panelDevice.channelType.${spec.channelType}`) : null,
          '·',
          labels.join(', '),
        ]
          .filter(Boolean)
          .join(' '),
        count,
      ),
    ),
    ...(bom.sleeveMm > 0 ? [row('cable:sleeve', t('budget.sleeve'), bom.sleeveMm / 1000)] : []),
    ...bom.cables.map((r) =>
      row(
        'cable:' + JSON.stringify(r.cableType),
        t('budget.cable') + ' ' + (r.cableType ?? t('bom.unknown')),
        r.lengthMm / 1000,
        null,
        r.missing,
      ),
    ),
  ];
  const groups = [
    { key: 'materials', items: materials },
    { key: 'labor', items: labor },
  ] as const;
  const visible = groups.filter(
    (g) => g.items.length && (invoices || tab === 'summary' || tab === g.key),
  );
  const rows = visible.flatMap((g) => g.items);
  const subtotal = (items: typeof rows) => items.reduce((sum, r) => sum + (r.cents ?? 0), 0);
  const title = t('budget.' + tab);
  const includeWork = tab !== 'materials' && labor.length > 0;

  const n = rows.filter((r) => r.price === null).length,
    m = rows.reduce((s, r) => s + r.missing, 0);
  const rooms = Object.values(project.rooms).map((r, i) => ({
    id: r.id,
    label: [
      project.floors[r.floorId]?.name,
      [r.number, r.name].filter(Boolean).join(' ') || t('budget.room', { n: i + 1 }),
    ].join(' · '),
  }));
  const label =
    rooms.find((r) => r.id === scope)?.label ?? t(scope === 'all' ? 'budget.all' : 'budget.none');
  const total = subtotal(rows);
  const caption = t(
    n || m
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
    const bytes = writeXlsx([
      {
        name: title,
        columnWidths: [65, 14, 12, 17, 17, 23],
        rows: [
          [
            t('budget.item'),
            t('budget.amount'),
            t('budget.measure'),
            t('budget.unit'),
            t('budget.cost'),
            t('bom.cableMissing'),
          ],
          ...rows.map((r) => [
            r.name,
            r.qty,
            r.metres ? 'm' : t('bom.unit'),
            r.price,
            r.cents === null || (!r.qty && r.missing) ? null : r.cents / 100,
            r.missing || null,
          ]),
          [],
          [caption, null, null, null, total / 100],
          [project.name + ' · ' + label],
          [t('budget.missing', { n, m })],
          ...(includeWork ? [[workSummary], [t('budget.jobsNote')]] : []),
          ...(includeWork && chases.length ? [[t('budget.chaseNote')]] : []),
          [t('budget.note')],
          [t('bom.note')],
        ],
      },
    ]);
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
          disabled={invoices}
          aria-label={t('budget.scope')}
          value={scope}
          onChange={(e) => {
            expand('');
            setScope(e.target.value);
          }}
        >
          <option value="all">{t('budget.all')}</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
          <option value="none">{t('budget.none')}</option>
        </select>
        {!invoices && (
          <>
            <button disabled={!rows.length} onClick={() => window.print()}>
              {t('budget.print')}
            </button>
            <button disabled={!rows.length} onClick={excel}>
              {t('budget.excel')}
            </button>
          </>
        )}
        <button onClick={close}>{t('link.close')}</button>
      </div>
      <div className="budget-tabs">
        <div role="group" aria-label={t('budget.view')}>
          {(['summary', 'materials', 'labor', 'invoices'] as const).map((key) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key);
                expand('');
              }}
            >
              {t('budget.' + key)}
            </button>
          ))}
        </div>
        {!invoices && (
          <label>
            <input type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} />
            {t('budget.printPrices')}
          </label>
        )}
      </div>
      {invoices ? (
        <Invoices rows={rows} plan={total} partial={!!(n || m || !rows.length)} />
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
                                  {t(r.strip ? 'bom.stripMissing' : 'bom.cableMissing')} ·{' '}
                                  {r.missing}
                                </div>
                              )}
                            </td>
                            <td>
                              {r.qty.toLocaleString('cs-CZ')} {r.metres ? 'm' : t('bom.unit')}
                            </td>
                            {prices && (
                              <>
                                <td>{r.price === null ? '—' : money(Math.round(r.price * 100))}</td>
                                <td>
                                  {r.cents === null || (!r.qty && r.missing) ? '—' : money(r.cents)}
                                </td>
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
                    {(n > 0 || m > 0) && <p>{t('budget.missing', { n, m })}</p>}
                  </footer>
                )}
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
                          {r.name}
                          {locations.has(r.key) && (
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
                                  {[...locations.get(r.key)!].map((deviceId) => {
                                    const info = infos.get(deviceId);
                                    if (!info) return null;
                                    const { device, roomId } = info;
                                    const room =
                                      rooms.find((o) => o.id === roomId)?.label ??
                                      [project.floors[device.floorId]?.name, t('budget.none')].join(
                                        ' · ',
                                      );
                                    const pos = resolveDevice(project, device);
                                    return (
                                      <li key={deviceId}>
                                        <button
                                          disabled={!pos}
                                          onClick={() => showDevice(deviceId, metres(r.key))}
                                        >
                                          <strong>{room}</strong>
                                          <span>
                                            {[device.label, info.item?.name ?? device.catalogCode]
                                              .filter(Boolean)
                                              .join(' · ')}
                                          </span>
                                          <span>
                                            {pos
                                              ? t('budget.position', {
                                                  x: Math.round(pos.pose.x),
                                                  y: Math.round(pos.pose.y),
                                                })
                                              : t('budget.noPosition')}
                                            {pos?.heightMm != null &&
                                              ' · ' +
                                                t('budget.height', { n: Math.round(pos.heightMm) })}
                                          </span>
                                          <b>
                                            {t(
                                              metres(r.key)
                                                ? 'budget.source'
                                                : r.key.startsWith('panel:')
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
                          )}
                          {r.missing > 0 && (
                            <div>
                              {t(r.strip ? 'bom.stripMissing' : 'bom.cableMissing')} · {r.missing}
                            </div>
                          )}
                        </td>
                        <td>
                          {r.qty.toLocaleString('cs-CZ')} {r.metres ? 'm' : t('bom.unit')}
                        </td>
                        <td>
                          <Price
                            key={scope + ':' + r.price + ':' + r.own}
                            code={r.key}
                            name={r.name}
                            value={r.price}
                            own={r.own}
                          />
                        </td>
                        <td>{r.cents === null || (!r.qty && r.missing) ? '—' : money(r.cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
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
}: {
  code: string;
  name: string;
  value: number | null;
  own: boolean;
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
        value !== null && <small>{t(own ? 'budget.own' : 'budget.catalog')}</small>
      )}
    </>
  );
}
