import {
  type Defect,
  type DefectInput,
  type DefectRow,
  PHOTO_TRADES,
  type SitePlace,
  atPlace,
  defectRows,
  defectWarranty,
  removeDefect,
  saveDefect,
} from '@ed/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type SiteTab, useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { Action, Switcher } from '../ui/controls';
import { FilterBar, matches } from '../ui/filter';
import { NameField } from './Contacts';
import { attempt } from './attempt';
import { today } from './DiaryForm';
import { DiaryPhoto } from './DiaryPhoto';
import { Choice, Text } from './diaryRows';
import { type Place, PlaceFields } from './PlaceFields';
import { Area, FormEnd, type FormProps, useForm } from './siteForm';
import { placeText, shortDay } from './siteText';

const blank = (place: Place): DefectInput => ({
  name: '',
  note: '',
  trade: 'structure',
  ...place,
  responsible: '',
  contractId: null,
  foundOn: today(),
  due: '',
  fixedOn: '',
  claimedOn: '',
  acceptedOn: '',
  photos: [],
});

const FILTERS = ['open', 'fixed', 'accepted', 'claimed', 'all'] as const;

/** Vady a nedodělky: co, kde, kdo a do kdy opraví, s fotkami a převzetím opravy. */
export function Defects({
  place,
  onDirty,
  onOpen,
  start,
}: {
  place: SitePlace;
  onDirty: (dirty: boolean) => void;
  onOpen: (tab: SiteTab) => void;
  /** Místo nové vady, kterou žádá odkaz z výkresu. */
  start?: Place | undefined;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const [editing, setEditing] = useState<DefectInput | null>(null);
  useEffect(() => {
    if (!start) return;
    edit(blank(start));
    // žádost je vyřízená, další návrat na záložku formulář neotevře
    useNavStore.setState((s) => ({
      sitePage: s.sitePage && { ...s.sitePage, at: { kind: 'site', tab: 'defects' } },
    }));
  }, [start]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('open');
  const [query, search] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const edit = (next: DefectInput | null) => {
    onDirty(false);
    setError('');
    setEditing(next);
  };
  if (editing)
    return (
      <DefectForm
        value={editing}
        onDirty={onDirty}
        onDone={() => edit(null)}
        onBack={(dirty) => {
          if (!dirty || window.confirm(t('tender.leave'))) edit(null);
        }}
      />
    );
  const run = (command: Parameters<typeof attempt>[0]) => setError(attempt(command) ?? '');
  const all = defectRows(p, today()).filter((r) => atPlace(r.place, place));
  const shown = all
    .filter((r) =>
      filter === 'claimed' ? !!r.defect?.claimedOn : filter === 'all' || r.state === filter,
    )
    .filter((r) => matches(query, r.name, r.responsible, r.defect?.note, placeText(p, r.place, t)));
  return (
    <>
      <div className="diary-quick">
        <button
          className="primary"
          onClick={() =>
            edit(
              blank({
                floorId: place.floorId ?? null,
                roomId: place.roomId ?? null,
                wallId: place.wallId ?? null,
                point: null,
              }),
            )
          }
        >
          {t('defect.add')}
        </button>
        <button
          disabled={busy || !shown.length}
          onClick={() => {
            setBusy(true);
            setError('');
            const { assets } = useProjectStore.getState();
            import('../export/defects-pdf')
              .then((m) => m.defectsPdf(p, shown, assets, t))
              .catch(() => setError(t('defect.pdfError')))
              .finally(() => setBusy(false));
          }}
        >
          {t('defect.pdf', { n: shown.length })}
        </button>
      </div>
      {all.length ? (
        <div className="diary-bar">
          <FilterBar
            label={t('defect.search')}
            hint={t('defect.searchHint')}
            query={query}
            onQuery={search}
            shown={shown.length}
            total={all.length}
          >
            <Switcher
              label={t('defect.filter')}
              value={filter}
              options={FILTERS.map((k) => [k, t(`defect.filters.${k}`)] as const)}
              onChange={setFilter}
            />
          </FilterBar>
        </div>
      ) : (
        <p>{t('defect.none')}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {all.length > 0 && !shown.length && <p>{t('tender.noMatch')}</p>}
      {shown.map((r) => (
        <DefectCard
          key={r.key}
          row={r}
          onSave={(d) => run(saveDefect(d))}
          onEdit={edit}
          onRemove={(d) => {
            if (window.confirm(t('defect.removeAsk', { name: d.name })))
              run(removeDefect({ id: d.id }));
          }}
          onInspection={() => onOpen('inspections')}
        />
      ))}
    </>
  );
}

function DefectCard({
  row: r,
  onSave,
  onEdit,
  onRemove,
  onInspection,
}: {
  row: DefectRow;
  onSave: (d: Defect) => void;
  onEdit: (d: Defect) => void;
  onRemove: (d: Defect) => void;
  onInspection: () => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const assets = useProjectStore((s) => s.assets);
  const d = r.defect;
  const contract = p.contracts?.find((c) => c.id === d?.contractId);
  const warranty = d && !d.acceptedOn ? defectWarranty(p, d, today()) : null;
  const facts = [
    placeText(p, r.place, t),
    d && t(`photo.trades.${d.trade}`),
    r.responsible && `${t('defect.responsible')}: ${r.responsible}`,
    contract && `${t('defect.contract')}: ${contract.name}`,
    `${t('defect.foundOn')} ${shortDay(r.foundOn)}`,
    r.due && `${t('defect.due')} ${shortDay(r.due)}`,
    d?.claimedOn && `${t('defect.claimedOn')} ${shortDay(d.claimedOn)}`,
    warranty?.inTime && t('contract.warrantyUntil', { date: shortDay(warranty.until) }),
    d?.fixedOn && `${t('defect.fixedOn')} ${shortDay(d.fixedOn)}`,
    d?.acceptedOn && `${t('defect.acceptedOn')} ${shortDay(d.acceptedOn)}`,
  ].filter(Boolean);
  return (
    <article aria-label={r.name}>
      <div className="diary-bar">
        <strong>
          {r.name}{' '}
          <span
            className="tender-state"
            data-state={r.state === 'accepted' ? 'decided' : 'toDecide'}
          >
            {t(`defect.state.${r.state}`)}
          </span>
        </strong>
        <div>
          {!d && (
            <Action small onClick={onInspection}>
              {t('defect.inInspection')}
            </Action>
          )}
          {d && r.state === 'open' && (
            <Action small onClick={() => onSave({ ...d, fixedOn: today() })}>
              {t('defect.fixToday')}
            </Action>
          )}
          {d && r.state === 'open' && contract?.doneOn && !d.claimedOn && (
            <>
              {' '}
              <Action small onClick={() => onSave({ ...d, claimedOn: today() })}>
                {t('defect.claim')}
              </Action>
            </>
          )}
          {d && r.state === 'fixed' && (
            <>
              <Action small onClick={() => onSave({ ...d, acceptedOn: today() })}>
                {t('defect.accept')}
              </Action>{' '}
              <Action small onClick={() => onSave({ ...d, fixedOn: '' })}>
                {t('defect.reopen')}
              </Action>
            </>
          )}
          {d && (
            <>
              {' '}
              <Action small onClick={() => onEdit(d)}>
                {t('inspection.edit')}
              </Action>{' '}
              <Action small kind="danger" onClick={() => onRemove(d)}>
                {t('action.delete')}
              </Action>
            </>
          )}
        </div>
      </div>
      <small>{facts.join(' · ')}</small>
      {warranty && !warranty.inTime && (
        <p className="diary-missing">
          {t('defect.outOfWarranty', { date: shortDay(warranty.until) })}
        </p>
      )}
      {r.late && <p className="diary-missing">{t('defect.late')}</p>}
      {d?.note && <p style={{ whiteSpace: 'pre-wrap' }}>{d.note}</p>}
      {!!d?.photos.length && (
        <div className="diary-images">
          {d.photos.map((key) => (
            <DiaryPhoto key={key} bytes={assets[key]} />
          ))}
        </div>
      )}
    </article>
  );
}

function DefectForm({
  value,
  onDirty,
  onBack,
  onDone,
}: FormProps & { value: DefectInput | Defect }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { assets, addAsset } = useProjectStore.getState();
  const { v, set, dirty, error, setError } = useForm<DefectInput>(value, onDirty);
  const [pending, setPending] = useState<Record<string, Uint8Array>>({});
  const [busy, setBusy] = useState(false);
  async function addPhotos(files: File[]) {
    setBusy(true);
    setError('');
    try {
      const { photoJpeg } = await import('../import/photo');
      const next: Record<string, Uint8Array> = {};
      for (const file of files)
        next[`defects/${crypto.randomUUID()}.jpg`] = await photoJpeg(file, 1800, 0.84);
      setPending((old) => ({ ...old, ...next }));
      set({ photos: [...v.photos, ...Object.keys(next)] });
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
        if (busy) return;
        // fotka musí být v projektu dřív než odkaz na ni
        for (const key of v.photos) if (pending[key]) addAsset(key, pending[key]);
        const problem = attempt(saveDefect(v));
        if (problem) setError(problem);
        else onDone();
      }}
    >
      <h3>{t(value.id ? 'defect.edit' : 'defect.new')}</h3>
      <div className="diary-line">
        <Text
          wide
          required
          label={t('defect.name')}
          value={v.name}
          onChange={(name) => set({ name })}
        />
        <Choice
          label={t('defect.trade')}
          value={v.trade}
          options={PHOTO_TRADES.map((k) => [k, t(`photo.trades.${k}`)] as const)}
          onChange={(trade) => set({ trade })}
        />
        {!!p.contracts?.length && (
          <Choice<string>
            label={t('defect.contract')}
            value={v.contractId ?? ''}
            options={[
              ['', '—'],
              ...p.contracts.map((c) => [c.id, `${c.name} · ${c.supplier}`] as const),
            ]}
            onChange={(id) => {
              const contract = p.contracts!.find((c) => c.id === id);
              set({
                contractId: contract?.id ?? null,
                responsible: v.responsible || contract?.supplier || '',
              });
            }}
          />
        )}
        <NameField
          label={t('defect.responsible')}
          value={v.responsible}
          onChange={(responsible) => set({ responsible })}
        />
        {(['foundOn', 'due', 'claimedOn', 'fixedOn', 'acceptedOn'] as const).map((k) => (
          <Text
            key={k}
            type="date"
            required={k === 'foundOn'}
            label={t(`defect.${k}`)}
            value={v[k]}
            onChange={(date) => set({ [k]: date })}
          />
        ))}
        <PlaceFields value={v} onChange={(to) => set(to)} />
      </div>
      <Area label={t('defect.note')} value={v.note} onChange={(note) => set({ note })} />
      <label>
        {t('diary.photos')}
        <input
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
      <div className="diary-images">
        {v.photos.map((key) => (
          <div key={key} className="diary-photo">
            <DiaryPhoto bytes={pending[key] ?? assets[key]} />
            <button
              type="button"
              onClick={() => set({ photos: v.photos.filter((k) => k !== key) })}
            >
              {t('diary.removePhoto')}
            </button>
          </div>
        ))}
      </div>
      <FormEnd save={t('defect.save')} error={error} busy={busy} onBack={() => onBack(dirty)} />
    </form>
  );
}
