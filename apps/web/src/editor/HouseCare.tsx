import {
  type Care,
  type CareHint,
  type CareInput,
  type CareRow,
  type Meter,
  type MeterInput,
  type SitePlace,
  atPlace,
  careCalendar,
  careHints,
  careRows,
  meterUse,
  removeCare,
  removeMeter,
  saveCare,
  saveMeter,
} from '@ed/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadBytes, projectFileName } from '../file';
import { ids, useProjectStore } from '../store';
import { Action, Switcher } from '../ui/controls';
import { NameField } from './Contacts';
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { Num, Rows, Text } from './diaryRows';
import { PlaceFields, noPlace } from './PlaceFields';
import { Area, FormEnd, type FormProps, useForm } from './siteForm';
import { placeText, shortDay } from './siteText';

const number = (n: number, digits = 1) =>
  n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const PARTS = ['care', 'meters'] as const;
/** Kolik posledních odečtů karta ukáže. */
const SHOWN = 12;

/** Správa hotového domu: údržba s termíny a odečty měřičů. */
export function HouseCare({
  place,
  onDirty,
}: {
  place: SitePlace;
  onDirty: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [part, setPart] = useState<(typeof PARTS)[number]>('care');
  const [care, setCare] = useState<CareInput | null>(null);
  const [meter, setMeter] = useState<MeterInput | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => {
    onDirty(false);
    setError('');
    setCare(null);
    setMeter(null);
  };
  const form = {
    onDirty,
    onDone: close,
    onBack: (dirty: boolean) => {
      if (!dirty || window.confirm(t('tender.leave'))) close();
    },
  };
  if (care) return <CareForm value={care} {...form} />;
  if (meter) return <MeterForm value={meter} {...form} />;

  const run = (command: Parameters<typeof attempt>[0]) => {
    const problem = attempt(command);
    setError(problem ?? '');
    return !problem;
  };
  const rows = careRows(p, today()).filter((r) => atPlace(r.care, place));
  const name = p.site?.name || p.name;
  const hintName = (k: CareHint) => t(`care.hints.${k}`);
  const hints = careHints(p).filter((k) => !p.care?.some((x) => x.name === hintName(k)));
  const add = (title = '') =>
    setCare({
      name: title,
      note: '',
      everyMonths: null,
      firstOn: '',
      responsible: '',
      ...noPlace,
      floorId: place.floorId ?? null,
      roomId: place.roomId ?? null,
      wallId: place.wallId ?? null,
      log: [],
    });
  return (
    <>
      <div className="diary-quick">
        <Switcher
          label={t('care.part')}
          value={part}
          options={PARTS.map((k) => [k, t(`care.parts.${k}`)] as const)}
          onChange={setPart}
        />
        {part === 'care' ? (
          <button className="primary" onClick={() => add()}>
            {t('care.add')}
          </button>
        ) : (
          <button
            className="primary"
            onClick={() => setMeter({ name: '', number: '', unit: '', note: '', readings: [] })}
          >
            {t('meter.add')}
          </button>
        )}
        {part === 'care' && (
          <button
            disabled={!careRows(p, today()).some((r) => r.next)}
            onClick={() =>
              downloadBytes(
                new TextEncoder().encode(careCalendar(p, today(), `${t('care.title')} – ${name}`)),
                `${projectFileName(name).replace(/\.\w+$/, '')}-udrzba.ics`,
                'text/calendar',
              )
            }
          >
            {t('care.calendar')}
          </button>
        )}
        <button
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError('');
            import('../export/house-pdf')
              .then((m) => m.housePdf(p, today(), t))
              .catch(() => setError(t('care.pdfError')))
              .finally(() => setBusy(false));
          }}
        >
          {t('care.pdf')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {part === 'care' ? (
        <>
          {!rows.length && <p>{t('care.none')}</p>}
          {rows.map((r) => (
            <CareCard
              key={r.care.id}
              row={r}
              onDone={() =>
                run(
                  saveCare({
                    ...r.care,
                    log: [
                      ...r.care.log,
                      { id: ids.next(), date: today(), who: r.care.responsible, note: '' },
                    ],
                  }),
                )
              }
              onEdit={() => setCare(r.care)}
              onRemove={() => {
                if (window.confirm(t('care.removeAsk', { name: r.care.name })))
                  run(removeCare({ id: r.care.id }));
              }}
            />
          ))}
          {hints.length > 0 && (
            <section aria-label={t('care.hint')} data-testid="care-hints">
              <h3>{t('care.hint')}</h3>
              <p>{t('care.hintNote')}</p>
              <div className="diary-quick">
                {hints.map((k) => (
                  <Action small key={k} onClick={() => add(hintName(k))}>
                    {hintName(k)}
                  </Action>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          {!p.meters?.length && <p>{t('meter.none')}</p>}
          {p.meters?.map((m) => (
            <MeterCard
              key={m.id}
              meter={m}
              onSave={(v) => run(saveMeter(v))}
              onEdit={() => setMeter(m)}
              onRemove={() => {
                if (window.confirm(t('meter.removeAsk', { name: m.name })))
                  run(removeMeter({ id: m.id }));
              }}
            />
          ))}
        </>
      )}
    </>
  );
}

function CareCard({
  row: { care: c, last, next, state },
  onDone,
  onEdit,
  onRemove,
}: {
  row: CareRow;
  onDone: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const facts = [
    placeText(p, c, t),
    c.responsible && `${t('care.responsible')}: ${c.responsible}`,
    !!c.everyMonths && t('care.every', { count: c.everyMonths }),
    last && `${t('care.last')} ${shortDay(last)}`,
    next && `${t('care.next')} ${shortDay(next)}`,
  ].filter(Boolean);
  const log = [...c.log].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <article aria-label={c.name}>
      <div className="diary-bar">
        <strong>
          {c.name}{' '}
          <span className="tender-state" data-state={state === 'done' ? 'decided' : 'toDecide'}>
            {t(`care.state.${state}`)}
          </span>
        </strong>
        <div className="diary-quick">
          {state !== 'done' && last !== today() && (
            <Action small onClick={onDone}>
              {t('care.doneToday')}
            </Action>
          )}
          <Action small onClick={onEdit}>
            {t('inspection.edit')}
          </Action>
          <Action small kind="danger" onClick={onRemove}>
            {t('action.delete')}
          </Action>
        </div>
      </div>
      <small>{facts.join(' · ')}</small>
      {state === 'late' && <p className="diary-missing">{t('care.late')}</p>}
      {state === 'noDate' && <p className="diary-missing">{t('care.noDate')}</p>}
      {c.note && <p style={{ whiteSpace: 'pre-wrap' }}>{c.note}</p>}
      {log.length > 0 && (
        <details>
          <summary>{t('care.history', { n: log.length })}</summary>
          <ul>
            {log.map((x) => (
              <li key={x.id}>{[shortDay(x.date), x.who, x.note].filter(Boolean).join(' · ')}</li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

function CareForm({ value, onDirty, onBack, onDone }: FormProps & { value: CareInput | Care }) {
  const { t } = useTranslation();
  const { v, set, dirty, error, setError } = useForm<CareInput>(value, onDirty);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const problem = attempt(saveCare(v));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(value.id ? 'care.edit' : 'care.new')}</h3>
      <div className="diary-line">
        <Text
          wide
          required
          label={t('care.name')}
          value={v.name}
          onChange={(name) => set({ name })}
        />
        <Num
          label={t('care.everyMonths')}
          value={v.everyMonths}
          max={600}
          onChange={(n) => set({ everyMonths: n && Math.max(1, Math.round(n)) })}
        />
        {!v.log.length && (
          <Text
            type="date"
            label={t('care.firstOn')}
            value={v.firstOn}
            onChange={(firstOn) => set({ firstOn })}
          />
        )}
        <NameField
          label={t('care.responsible')}
          value={v.responsible}
          onChange={(responsible) => set({ responsible })}
        />
        <PlaceFields value={v} onChange={(to) => set(to)} />
      </div>
      <small>{t('care.intervalHint')}</small>
      <Area label={t('care.note')} value={v.note} onChange={(note) => set({ note })} />
      <Rows
        label={t('care.log')}
        add={t('care.addLog')}
        items={v.log}
        blank={() => ({ date: today(), who: v.responsible, note: '' })}
        onChange={(log) => set({ log })}
      >
        {(x, change) => (
          <>
            <Text
              type="date"
              required
              label={t('care.doneOn')}
              value={x.date}
              onChange={(date) => change({ date })}
            />
            <NameField label={t('care.who')} value={x.who} onChange={(who) => change({ who })} />
            <Text
              wide
              label={t('care.result')}
              value={x.note}
              onChange={(note) => change({ note })}
            />
          </>
        )}
      </Rows>
      <FormEnd save={t('care.save')} error={error} onBack={() => onBack(dirty)} />
    </form>
  );
}

function MeterCard({
  meter: m,
  onSave,
  onEdit,
  onRemove,
}: {
  meter: Meter;
  onSave: (m: Meter) => boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [date, setDate] = useState(today);
  const [value, setValue] = useState<number | null>(null);
  const use = meterUse(m);
  const last = m.readings.at(-1);
  const recent = m.readings.map((r, i) => ({ r, use: use.periods[i - 1] })).slice(-SHOWN);
  return (
    <article aria-label={m.name}>
      <div className="diary-bar">
        <strong>{m.name}</strong>
        <div className="diary-quick">
          <Action small onClick={onEdit}>
            {t('inspection.edit')}
          </Action>
          <Action small kind="danger" onClick={onRemove}>
            {t('action.delete')}
          </Action>
        </div>
      </div>
      <small>
        {[
          m.number && `${t('meter.number')} ${m.number}`,
          last && `${t('meter.state')} ${number(last.value, 3)} ${m.unit}, ${shortDay(last.date)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
      {m.note && <p style={{ whiteSpace: 'pre-wrap' }}>{m.note}</p>}
      <form
        className="diary-line"
        onSubmit={(e) => {
          e.preventDefault();
          if (value === null || !date) return;
          const reading = { id: ids.next(), date, value, newStart: null };
          if (onSave({ ...m, readings: [...m.readings, reading] })) setValue(null);
        }}
      >
        <Text type="date" required label={t('meter.date')} value={date} onChange={setDate} />
        <Num label={t('meter.value', { unit: m.unit })} value={value} onChange={setValue} />
        <button type="submit">{t('meter.addReading')}</button>
      </form>
      {use.years.length > 0 && (
        <table className="diary-table">
          <caption>{t('meter.years')}</caption>
          <thead>
            <tr>
              <th>{t('meter.year')}</th>
              <th>{t('meter.used', { unit: m.unit })}</th>
              <th>{t('meter.days')}</th>
            </tr>
          </thead>
          <tbody>
            {use.years.map((y) => (
              <tr key={y.year}>
                <th scope="row">{y.year}</th>
                <td>{number(y.used)}</td>
                <td>{y.days}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {recent.length > 0 && (
        <details>
          <summary>{t('meter.readings', { n: m.readings.length })}</summary>
          <table className="diary-table">
            <thead>
              <tr>
                <th>{t('meter.date')}</th>
                <th>{t('meter.value', { unit: m.unit })}</th>
                <th>{t('meter.used', { unit: m.unit })}</th>
                <th>{t('meter.perDay', { unit: m.unit })}</th>
              </tr>
            </thead>
            <tbody>
              {recent.reverse().map(({ r, use: u }) => (
                <tr key={r.id}>
                  <th scope="row">{shortDay(r.date)}</th>
                  <td>
                    {number(r.value, 3)}
                    {r.newStart !== null && (
                      <small> {t('meter.swapped', { n: number(r.newStart, 3) })}</small>
                    )}
                  </td>
                  <td>{u ? number(u.used, 3) : '—'}</td>
                  <td>{u ? number(u.perDay, 2) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </article>
  );
}

function MeterForm({ value, onDirty, onBack, onDone }: FormProps & { value: MeterInput | Meter }) {
  const { t } = useTranslation();
  const { v, set, dirty, error, setError } = useForm<MeterInput>(value, onDirty);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const problem = attempt(saveMeter(v));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(value.id ? 'meter.edit' : 'meter.new')}</h3>
      <div className="diary-line">
        <Text
          wide
          required
          label={t('meter.name')}
          value={v.name}
          onChange={(name) => set({ name })}
        />
        <Text
          required
          label={t('meter.unit')}
          value={v.unit}
          onChange={(unit) => set({ unit })}
          placeholder={t('meter.unitExample')}
        />
        <Text
          label={t('meter.number')}
          value={v.number}
          onChange={(serial) => set({ number: serial })}
        />
      </div>
      <Area label={t('care.note')} value={v.note} onChange={(note) => set({ note })} />
      <Rows
        label={t('meter.list')}
        add={t('meter.addRow')}
        items={v.readings}
        blank={() => ({ date: today(), value: 0, newStart: null })}
        onChange={(readings) => set({ readings })}
      >
        {(x, change) => (
          <>
            <Text
              type="date"
              required
              label={t('meter.date')}
              value={x.date}
              onChange={(date) => change({ date })}
            />
            <Num
              label={t('meter.value', { unit: v.unit })}
              value={x.value}
              onChange={(n) => change({ value: n ?? 0 })}
            />
            <Num
              label={t('meter.newStart')}
              value={x.newStart}
              onChange={(newStart) => change({ newStart })}
            />
          </>
        )}
      </Rows>
      <small>{t('meter.swapHint')}</small>
      <FormEnd save={t('meter.save')} error={error} onBack={() => onBack(dirty)} />
    </form>
  );
}
