import { roomChoices } from '@ed/geometry';
import {
  DIARY_EVENTS,
  type DiaryEntry,
  type DiaryEvent,
  type DiaryGoods,
  type DiaryInput,
  type DiaryJob,
  type DiaryPerson,
  GOODS_KINDS,
  PHOTO_PHASES,
  PHOTO_TRADES,
  type PhotoInfo,
  type Id,
  type Invoice,
  type Project,
  carryOver,
  diaryMissing,
  hoursBetween,
  previousEntry,
  saveDiaryEntry,
} from '@ed/core';
import { invoiceDeliveries } from '@ed/electrical';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomFor, bomRow } from '../bomView';
import { useCatalog } from '../catalog';
import { ids, useProjectStore } from '../store';
import { manualWeather } from '../weather';
import { attempt } from './attempt';
import { DiaryPhoto } from './DiaryPhoto';
import { DiaryWeather } from './DiaryWeather';
import { type DiaryDraft, clearDraft, storeDraft } from './diaryDraft';
import { useCableTable } from './routing';
import { PlaceFields, noPlace } from './PlaceFields';
import { Check, Choice, Num, Rows, Text } from './diaryRows';

export const today = () => new Date().toLocaleDateString('sv-SE');
export const dayText = (date: string) =>
  new Date(date + 'T12:00').toLocaleDateString('cs-CZ', { dateStyle: 'medium' });
const WEATHER = ['clear', 'cloudy', 'rain', 'snow', 'wind', 'frost'] as const;

/** Rozepsaný zápis bez odkazů na to, co mezitím z projektu zmizelo; jinak by nešel uložit. */
function usable(e: DiaryInput, p: Project): DiaryInput {
  const bill = (id: Id | undefined) => !!id && !!p.invoices?.some((i) => i.id === id);
  const at = <T extends { floorId: Id | null; roomId: Id | null; wallId: Id | null }>(x: T): T => ({
    ...x,
    floorId: x.floorId && p.floors[x.floorId] ? x.floorId : null,
    roomId: x.roomId && p.rooms[x.roomId] ? x.roomId : null,
    wallId: x.wallId && p.walls[x.wallId] ? x.wallId : null,
  });
  return {
    ...e,
    id: p.diary?.some((d) => d.id === e.id) ? e.id : undefined,
    stageId: p.siteStages?.some((s) => s.id === e.stageId) ? e.stageId : undefined,
    invoiceIds: e.invoiceIds.filter(bill),
    goods: e.goods?.map((g) => ({ ...g, invoiceId: bill(g.invoiceId) ? g.invoiceId : undefined })),
    jobs: e.jobs?.map((j) => ({ ...j, roomId: j.roomId && p.rooms[j.roomId] ? j.roomId : null })),
    photoInfo: e.photoInfo?.map(at),
  };
}

/** Denní zápis: nahoře to, co se vyplňuje každý den, zbytek po rozbalení. */
export function DiaryForm({
  current,
  resumed,
  pickPhoto,
  busy,
  setBusy,
  billLabel,
  done,
}: {
  current: DiaryEntry | null;
  /** Rozepsaný zápis obnovený z prohlížeče. */
  resumed: DiaryDraft | null;
  /** Rovnou nabídnout výběr fotky. */
  pickPhoto: boolean;
  busy: boolean;
  setBusy: (b: boolean) => void;
  billLabel: (i: Invoice) => string;
  done: () => void;
}) {
  const { t } = useTranslation();
  const { project, assets, addAsset } = useProjectStore();
  const bills = project.invoices ?? [];
  const { catalog } = useCatalog();
  const { lines } = bomFor(project, catalog, useCableTable());
  const items = useMemo(
    () => new Map(lines.map((l) => [l.key, bomRow(project, l, t)])),
    [lines, project, t],
  );
  /** Řádek výkazu; položka, která v něm už není, zůstane vybraná. */
  const itemChoice = (
    key: string | undefined,
    name: string,
    work: boolean,
    pick: (key: string | undefined, row: { name: string; unit: string } | undefined) => void,
  ) => (
    <Choice<string>
      label={t('diary.item')}
      value={key ?? ''}
      options={[
        ['', t('diary.noItem')],
        ...[...items]
          .filter(([k]) => k.startsWith('work:') === work)
          .map(([k, row]) => [k, row.name] as const),
        ...(key && !(items.has(key) && key.startsWith('work:') === work)
          ? ([[key, name]] as const)
          : []),
      ]}
      onChange={(k) => pick(k || undefined, items.get(k))}
    />
  );
  const [v, setV] = useState<DiaryInput>(
    () =>
      (resumed && usable(resumed.entry, project)) ??
      current ?? {
        date: today(),
        stageId: project.siteStages?.find((s) => s.state === 'active')?.id,
        author: previousEntry(project.diary ?? [], today())?.author ?? '',
        work: '',
        crew: '',
        weather: '',
        photos: [],
        invoiceIds: [],
      },
  );
  const [pending, setPending] = useState<Record<string, Uint8Array>>(resumed?.photos ?? {});
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  /** Den, ze kterého se převzaly údaje; před uložením je musí uživatel zkontrolovat. */
  const [carried, setCarried] = useState<{ date: string; checked: boolean } | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const picked = useRef(false);
  useEffect(() => {
    if (!pickPhoto || picked.current) return;
    picked.current = true;
    files.current?.click();
  }, [pickPhoto]);
  // rozepsaný text se průběžně ukládá v prohlížeči; při schování stránky hned, telefon ji může zahodit
  const first = useRef(v);
  useEffect(() => {
    if (v === first.current) return;
    const keep = () =>
      void storeDraft({
        projectId: project.id,
        entry: v,
        photos: Object.fromEntries(
          v.photos.flatMap((k) => (pending[k] ? [[k, pending[k]] as const] : [])),
        ),
        savedAt: new Date().toISOString(),
      });
    const timer = setTimeout(keep, 400);
    const hidden = () => document.visibilityState === 'hidden' && keep();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [v, pending, project.id]);
  const set = (c: Partial<DiaryInput>) => setV((old) => ({ ...old, ...c }));
  const last = previousEntry(
    (project.diary ?? []).filter((e) => e.id !== current?.id),
    v.date,
  );
  const missing = diaryMissing(v);
  const rooms = roomChoices(project, t('room.unnamed')).map((r) => [r.id, r.label] as const);

  function store(draft: boolean) {
    if (busy) return;
    if (!draft && !v.work.trim() && !v.jobs?.length) return setError(t('diary.needWork'));
    if (!draft && carried && !carried.checked) return setError(t('diary.needCheck'));
    const entry = { ...v, draft: draft || undefined };
    const problem = attempt(saveDiaryEntry(entry));
    if (problem) return setError(/kontrol/.test(problem) ? problem : t('diary.invalid'));
    for (const key of v.photos) if (pending[key]) addAsset(key, pending[key]);
    void clearDraft(project.id);
    // bez trvalého úložiště smí prohlížeč při nedostatku místa projekt i fotky smazat
    if (v.photos.length) void navigator.storage?.persist?.().catch(() => false);
    done();
  }
  async function addPhotos(files: File[]) {
    setBusy(true);
    setError('');
    try {
      const { photoJpeg } = await import('../import/photo');
      const next: Record<string, Uint8Array> = {};
      for (const file of files)
        next['diary/' + crypto.randomUUID() + '.jpg'] = await photoJpeg(file, 1800, 0.84);
      setPending((p) => ({ ...p, ...next }));
      setV((old) => ({ ...old, photos: [...old.photos, ...Object.keys(next)] }));
    } catch {
      setError(t('diary.photoError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        store(false);
      }}
    >
      <div className="diary-row">
        <Text
          label={t('diary.date')}
          type="date"
          required
          value={v.date}
          onChange={(date) => set({ date })}
        />
        <Text
          label={t('diary.author')}
          value={v.author ?? ''}
          onChange={(author) => set({ author })}
        />
      </div>
      {!!project.siteStages?.length && (
        <Choice<string>
          label={t('stage.one')}
          value={v.stageId ?? ''}
          options={[['', '—'], ...project.siteStages.map((s) => [s.id, s.name] as const)]}
          onChange={(id) => set({ stageId: id || undefined })}
        />
      )}
      {last && !carried && (
        <button
          type="button"
          onClick={() => {
            set(carryOver(last));
            setCarried({ date: last.date, checked: false });
          }}
        >
          {t('diary.carry', { date: dayText(last.date) })}
        </button>
      )}
      {carried && (
        <Check
          label={t('diary.carried', { date: dayText(carried.date) })}
          checked={carried.checked}
          onChange={(checked) => setCarried({ ...carried, checked })}
        />
      )}
      <div className="diary-row">
        <Text
          label={t('diary.weather')}
          value={v.weather}
          maxLength={300}
          placeholder={t('diary.weatherHint')}
          onChange={(weather) => set({ weather })}
        />
        <Text
          label={t('diary.siteState')}
          value={v.siteState ?? ''}
          placeholder={t('diary.siteStateHint')}
          onChange={(siteState) => set({ siteState })}
        />
      </div>
      <div className="diary-quick" role="group" aria-label={t('diary.weatherQuick')}>
        {WEATHER.map((w) => (
          <button
            key={w}
            type="button"
            onClick={() =>
              setV((old) => ({
                ...old,
                weather:
                  t(`diary.sky.${w}`) +
                  old.weather.slice(manualWeather(old.weather).length).replace(/^(?=ČHMÚ )/, ' · '),
              }))
            }
          >
            {t(`diary.sky.${w}`)}
          </button>
        ))}
      </div>
      <DiaryWeather
        date={v.date}
        auto={!current && !resumed}
        onChange={(change) => setV((old) => ({ ...old, weather: change(old.weather) }))}
      />
      <Rows<DiaryPerson>
        label={t('diary.people')}
        add={t('diary.addPerson')}
        items={v.people ?? []}
        blank={() => ({
          name: '',
          surname: '',
          firm: '',
          from: '',
          to: '',
          hours: 0,
          kind: 'own',
        })}
        onChange={(people) => set({ people })}
      >
        {(p, change) => {
          const times = (c: { from?: string; to?: string }) => {
            const hours = hoursBetween(c.from ?? p.from, c.to ?? p.to);
            change({ ...c, ...(hours === null ? {} : { hours }) });
          };
          return (
            <>
              <Text label={t('diary.name')} value={p.name} onChange={(name) => change({ name })} />
              <Text
                label={t('diary.surname')}
                value={p.surname}
                onChange={(surname) => change({ surname })}
              />
              <Text label={t('diary.firm')} value={p.firm} onChange={(firm) => change({ firm })} />
              <Choice
                label={t('diary.kind')}
                value={p.kind}
                options={(['own', 'paid'] as const).map((k) => [k, t(`diary.kinds.${k}`)])}
                onChange={(kind) => change({ kind })}
              />
              <Text
                label={t('diary.from')}
                type="time"
                value={p.from}
                onChange={(from) => times({ from })}
              />
              <Text
                label={t('diary.to')}
                type="time"
                value={p.to}
                onChange={(to) => times({ to })}
              />
              <Num
                label={t('diary.hours')}
                value={p.hours}
                max={24}
                onChange={(hours) => change({ hours: hours ?? 0 })}
              />
            </>
          );
        }}
      </Rows>
      <label>
        {t('diary.crew')}
        <input maxLength={300} value={v.crew} onChange={(e) => set({ crew: e.target.value })} />
      </label>
      <label>
        {t('diary.work')}
        <textarea
          maxLength={10000}
          rows={5}
          value={v.work}
          onChange={(e) => set({ work: e.target.value })}
          placeholder={t('diary.workHint')}
        />
      </label>
      <Rows<DiaryJob>
        label={t('diary.jobs')}
        add={t('diary.addJob')}
        items={v.jobs ?? []}
        blank={() => ({ text: '', qty: null, unit: '', progress: '', roomId: null })}
        onChange={(jobs) => set({ jobs })}
      >
        {(j, change) => (
          <>
            {itemChoice(j.itemKey, j.text, true, (itemKey, row) =>
              change({
                itemKey,
                ...(row ? { text: row.name, unit: j.unit || row.unit } : {}),
              }),
            )}
            <Text
              label={t('diary.job')}
              required
              value={j.text}
              onChange={(text) => change({ text })}
            />
            <Num label={t('diary.qty')} value={j.qty} onChange={(qty) => change({ qty })} />
            <Text label={t('diary.unit')} value={j.unit} onChange={(unit) => change({ unit })} />
            <Text
              label={t('diary.progress')}
              value={j.progress}
              onChange={(progress) => change({ progress })}
            />
            <Choice<string>
              label={t('diary.room')}
              value={j.roomId ?? ''}
              options={[
                ['', '—'],
                ...rooms,
                ...(j.roomId && !project.rooms[j.roomId]
                  ? ([[j.roomId, t('diary.roomGone')]] as const)
                  : []),
              ]}
              onChange={(roomId) => change({ roomId: (roomId || null) as Id | null })}
            />
          </>
        )}
      </Rows>
      <label>
        {t('diary.photos')}
        <input
          ref={files}
          type="file"
          multiple
          accept="image/jpeg,image/png"
          disabled={busy}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void addPhotos(files);
          }}
        />
      </label>
      <small>{t(busy ? 'diary.photoBusy' : 'diary.photoCopy')}</small>
      <div>
        {v.photos.map((key) => (
          <div key={key} className="diary-photo">
            <DiaryPhoto bytes={pending[key] ?? assets[key]} />
            <PhotoFields
              value={v.photoInfo?.find((i) => i.key === key)}
              photo={key}
              onChange={(next) =>
                set({ photoInfo: [...(v.photoInfo ?? []).filter((i) => i.key !== key), next] })
              }
            />
            <button
              type="button"
              onClick={() =>
                set({
                  photos: v.photos.filter((k) => k !== key),
                  photoInfo: v.photoInfo?.filter((i) => i.key !== key),
                })
              }
            >
              {t('diary.removePhoto')}
            </button>
          </div>
        ))}
      </div>
      <Check
        label={t('diary.noGoods')}
        checked={!!v.noGoods}
        onChange={(noGoods) => set(noGoods ? { noGoods, goods: [] } : { noGoods })}
      />
      <Check
        label={t('diary.noMachinery')}
        checked={!!v.noMachinery}
        onChange={(noMachinery) =>
          set(noMachinery ? { noMachinery, machinery: '' } : { noMachinery })
        }
      />
      <details open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
        <summary>{t('diary.more')}</summary>
        {!v.noGoods && (
          <Rows<DiaryGoods>
            label={t('diary.goods')}
            add={t('diary.addGoods')}
            items={v.goods ?? []}
            blank={() => ({ kind: 'delivered', name: '', qty: null, unit: '', note: '' })}
            onChange={(goods) => set({ goods })}
          >
            {(g, change) => (
              <>
                <Choice
                  label={t('diary.kind')}
                  value={g.kind}
                  options={GOODS_KINDS.map((k) => [k, t(`diary.goodsKind.${k}`)])}
                  onChange={(kind) => change({ kind })}
                />
                {itemChoice(g.itemKey, g.name, false, (itemKey, row) =>
                  change({
                    itemKey,
                    ...(row ? { name: row.name, unit: g.unit || row.unit } : {}),
                  }),
                )}
                <Text
                  label={t('diary.goodsName')}
                  required
                  value={g.name}
                  onChange={(name) => change({ name })}
                />
                <Num label={t('diary.qty')} value={g.qty} onChange={(qty) => change({ qty })} />
                <Text
                  label={t('diary.unit')}
                  value={g.unit}
                  onChange={(unit) => change({ unit })}
                />
                <Text
                  label={t('diary.note')}
                  value={g.note}
                  onChange={(note) => change({ note })}
                />
              </>
            )}
          </Rows>
        )}
        {!v.noMachinery && (
          <Text
            wide
            label={t('diary.machinery')}
            value={v.machinery ?? ''}
            onChange={(machinery) => set({ machinery })}
          />
        )}
        <Text
          wide
          label={t('diary.dust')}
          value={v.dust ?? ''}
          onChange={(dust) => set({ dust })}
        />
        <Text
          wide
          label={t('diary.access')}
          value={v.access ?? ''}
          onChange={(access) => set({ access })}
        />
        <Rows<DiaryEvent>
          label={t('diary.events')}
          add={t('diary.addEvent')}
          items={v.events ?? []}
          blank={() => ({ kind: 'other', text: '' })}
          onChange={(events) => set({ events })}
        >
          {(ev, change) => (
            <>
              <Choice
                label={t('diary.kind')}
                value={ev.kind}
                options={DIARY_EVENTS.map((k) => [k, t(`diary.event.${k}`)])}
                onChange={(kind) => change({ kind })}
              />
              <Text
                wide
                required
                label={t('diary.eventText')}
                value={ev.text}
                maxLength={4000}
                onChange={(text) => change({ text })}
              />
            </>
          )}
        </Rows>
      </details>
      <fieldset>
        <legend>{t('diary.bills')}</legend>
        {bills.length
          ? bills.map((i) => (
              <Check
                key={i.id}
                label={billLabel(i)}
                checked={v.invoiceIds.includes(i.id)}
                onChange={(on) =>
                  set({
                    invoiceIds: on
                      ? [...v.invoiceIds, i.id]
                      : v.invoiceIds.filter((x) => x !== i.id),
                  })
                }
              />
            ))
          : t('diary.noBills')}
        {v.invoiceIds.map((id) => {
          const bill = bills.find((i) => i.id === id);
          const known = new Set(
            (v.goods ?? []).filter((g) => g.invoiceId === id).map((g) => g.itemKey),
          );
          const next = invoiceDeliveries(project, id, lines).filter((g) => !known.has(g.itemKey));
          return bill && next.length ? (
            <button
              key={id}
              type="button"
              onClick={() => {
                set({
                  noGoods: false,
                  goods: [
                    ...(v.goods ?? []),
                    ...next.map((g) => ({
                      ...g,
                      unit: items.get(g.itemKey)?.unit ?? g.unit,
                      id: ids.next(),
                    })),
                  ],
                });
                setMore(true);
              }}
            >
              {t('diary.fromBill', { n: bill.number, count: next.length })}
            </button>
          ) : null;
        })}
      </fieldset>
      {missing.length > 0 && (
        <p className="diary-missing" data-testid="diary-missing">
          {t('diary.missing', { list: missing.map((m) => t(`diary.check.${m}`)).join(', ') })}{' '}
          {t('diary.saveAnyway')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="diary-save">
        <button type="submit" className="primary" disabled={busy}>
          {t('diary.save')}
        </button>
        <button type="button" disabled={busy} onClick={() => store(true)}>
          {t('diary.saveDraft')}
        </button>
      </div>
    </form>
  );
}

function PhotoFields({
  value,
  photo,
  onChange,
}: {
  value: PhotoInfo | undefined;
  photo: string;
  onChange: (v: PhotoInfo) => void;
}) {
  const { t } = useTranslation();
  const v: PhotoInfo = value ?? {
    key: photo,
    takenOn: '',
    ...noPlace,
    trade: 'electrical',
    phase: 'before',
    note: '',
    dims: '',
    drawing: '',
  };
  const set = (c: Partial<PhotoInfo>) => onChange({ ...v, ...c });
  return (
    <details>
      <summary>{t(value ? 'photo.info' : 'photo.addInfo')}</summary>
      <div className="diary-line">
        <Choice
          label={t('photo.trade')}
          value={v.trade}
          options={PHOTO_TRADES.map((k) => [k, t(`photo.trades.${k}`)])}
          onChange={(trade) => set({ trade })}
        />
        <Choice
          label={t('photo.phase')}
          value={v.phase}
          options={PHOTO_PHASES.map((k) => [k, t(`photo.phases.${k}`)])}
          onChange={(phase) => set({ phase })}
        />
        <PlaceFields value={v} onChange={set} />
        <Text
          label={t('photo.takenOn')}
          type="date"
          value={v.takenOn}
          onChange={(takenOn) => set({ takenOn })}
        />
        <Text label={t('photo.dims')} value={v.dims} onChange={(dims) => set({ dims })} />
        <Text
          label={t('photo.drawing')}
          value={v.drawing}
          onChange={(drawing) => set({ drawing })}
        />
        <Text label={t('diary.note')} value={v.note} onChange={(note) => set({ note })} />
      </div>
    </details>
  );
}
