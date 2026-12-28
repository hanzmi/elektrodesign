import { NotebookRegular } from '@fluentui/react-icons';
import { useRef, useState } from 'react';
import {
  type DiaryEntry,
  type Invoice,
  deleteDiaryEntry,
  diaryHours,
  diaryMissing,
} from '@ed/core';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { downloadBytes } from '../file';
import { DiaryForm } from './DiaryForm';
import { DiaryPhoto } from './DiaryPhoto';
import { SiteCard } from './SiteCard';
import './diary.css';

const billLabel = (i: Invoice) =>
  i.supplier +
  ' · ' +
  i.number +
  ' · ' +
  (i.amount / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
export function SiteDiary({ disabled }: { disabled: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, edit] = useState<Draft>(null);
  const [busy, setBusy] = useState(false);
  function cancel() {
    if (busy) return;
    if (editing) {
      if (window.confirm('Zahodit rozepsaný zápis?')) edit(null);
    } else ref.current?.close();
  }
  return (
    <>
      <button
        className="buildings-link"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        <NotebookRegular aria-hidden /> Stavební deník
      </button>
      <dialog
        className="site-diary"
        data-mcp-private=""
        aria-label="Stavební deník"
        ref={ref}
        onKeyDown={(e) => e.stopPropagation()}
        onCancel={(e) => {
          e.preventDefault();
          cancel();
        }}
        onClose={() => setOpen(false)}
      >
        {open && (
          <Diary editing={editing} edit={edit} busy={busy} setBusy={setBusy} cancel={cancel} />
        )}
      </dialog>
    </>
  );
}
type Draft = DiaryEntry | 'new' | 'site' | null;
function Diary({
  editing,
  edit,
  busy,
  setBusy,
  cancel,
}: {
  editing: Draft;
  edit: (d: Draft) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  cancel: () => void;
}) {
  const { t } = useTranslation();
  const { project, dispatch, assets } = useProjectStore();
  const entries = project.diary ?? [],
    bills = project.invoices ?? [];
  const [query, search] = useState('');
  const current = typeof editing === 'string' ? null : editing;
  const hours = diaryHours(entries);
  const done = () => {
    edit(null);
    search('');
  };
  const list = entries
    .filter((e) =>
      [
        e.date,
        e.date.split('-').reverse().join('.'),
        e.work,
        e.weather,
        e.crew,
        e.author,
        e.siteState,
        ...(e.people ?? []).flatMap((p) => [`${p.name} ${p.surname}`, p.firm]),
        ...(e.jobs ?? []).map((j) => `${j.text} ${j.progress}`),
        ...(e.goods ?? []).map((g) => `${g.name} ${g.note}`),
        ...(e.events ?? []).map((x) => x.text),
        ...bills.filter((i) => e.invoiceIds.includes(i.id)).map(billLabel),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <>
      <div className="diary-bar">
        <div>
          <small>{project.name}</small>
          <h2>
            {t(
              editing === 'site'
                ? 'site.title'
                : current
                  ? 'diary.edit'
                  : editing
                    ? 'diary.new'
                    : 'diary.title',
            )}
          </h2>
        </div>
        <button disabled={busy} onClick={cancel}>
          {editing ? 'Zrušit' : 'Zavřít'}
        </button>
      </div>
      {editing === 'site' ? (
        <SiteCard done={done} />
      ) : editing ? (
        <DiaryForm
          current={current}
          busy={busy}
          setBusy={setBusy}
          billLabel={billLabel}
          done={done}
        />
      ) : (
        <>
          <div className="diary-bar">
            <input
              type="search"
              aria-label="Hledat v deníku"
              placeholder="Hledat práce, firmu nebo fakturu"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button onClick={() => edit('site')}>{t('site.title')}</button>
            <button className="primary" onClick={() => edit('new')}>
              + Přidat zápis
            </button>
          </div>
          {hours.own + hours.paid > 0 && (
            <p>
              {t('diary.sum', {
                own: hours.own.toLocaleString('cs-CZ'),
                paid: hours.paid.toLocaleString('cs-CZ'),
              })}
            </p>
          )}
          {!list.length && (
            <p>
              {entries.length
                ? 'Žádný zápis neodpovídá hledání.'
                : 'Zaznamenejte první práce na stavbě. K zápisu můžete připojit fotky i faktury.'}
            </p>
          )}
          {list.map((e) => (
            <article key={e.id}>
              <div className="diary-bar">
                <strong>
                  {new Date(e.date + 'T12:00').toLocaleDateString('cs-CZ', { dateStyle: 'full' })}
                </strong>
                <div>
                  <button onClick={() => edit(e)}>Upravit</button>{' '}
                  <button
                    onClick={() => {
                      if (
                        window.confirm(
                          'Smazat zápis včetně fotografií? Faktury zůstanou v projektu.',
                        )
                      )
                        dispatch(deleteDiaryEntry({ id: e.id }));
                    }}
                  >
                    Smazat
                  </button>
                </div>
              </div>
              {e.draft && <strong className="diary-draft">{t('diary.draft')}</strong>}
              <small>
                {[e.author, e.crew, e.weather, e.siteState].filter(Boolean).join(' · ')}
              </small>
              <p style={{ whiteSpace: 'pre-wrap' }}>{e.work}</p>
              <EntryDetails entry={e} />
              <div className="diary-images">
                {e.photos.map((key) => (
                  <DiaryPhoto key={key} bytes={assets[key]} />
                ))}
              </div>
              {bills
                .filter((i) => e.invoiceIds.includes(i.id))
                .map((i) => (
                  <div key={i.id}>
                    Faktura · {billLabel(i)}{' '}
                    {i.attachment && assets[i.attachment.assetId] && (
                      <button
                        onClick={() =>
                          downloadBytes(
                            assets[i.attachment!.assetId]!,
                            i.attachment!.name,
                            'application/pdf',
                          )
                        }
                      >
                        Stáhnout PDF
                      </button>
                    )}
                  </div>
                ))}
            </article>
          ))}
          <small>Pracovní evidence stavby. Zápisy lze zpětně upravovat.</small>
        </>
      )}
    </>
  );
}

const amount = (qty: number | null, unit: string) =>
  qty === null ? '' : `, ${qty.toLocaleString('cs-CZ')} ${unit}`.trimEnd();
function EntryDetails({ entry: e }: { entry: DiaryEntry }) {
  const { t } = useTranslation();
  const rooms = useProjectStore((s) => s.project.rooms);
  const rows = [
    ...(e.people ?? []).map((p) => [
      t(`diary.kinds.${p.kind}`),
      [`${p.name} ${p.surname}`.trim(), p.firm, p.from && p.to && `${p.from}–${p.to}`]
        .filter(Boolean)
        .join(', ') + `, ${p.hours.toLocaleString('cs-CZ')} h`,
    ]),
    ...(e.jobs ?? []).map((j) => [
      t('diary.job'),
      j.text +
        amount(j.qty, j.unit) +
        (j.roomId ? `, ${rooms[j.roomId]?.name ?? t('diary.roomGone')}` : '') +
        (j.progress && ` (${j.progress})`),
    ]),
    ...(e.goods ?? []).map((g) => [
      t(`diary.goodsKind.${g.kind}`),
      g.name + amount(g.qty, g.unit) + (g.note && ` (${g.note})`),
    ]),
    ...(e.noGoods ? [[t('diary.goods'), t('diary.none')]] : []),
    ...(e.noMachinery ? [[t('diary.machinery'), t('diary.none')]] : []),
    ...(['machinery', 'dust', 'access'] as const).flatMap((k) =>
      e[k] ? [[t(`diary.${k}`), e[k]]] : [],
    ),
    ...(e.events ?? []).map((x) => [t(`diary.event.${x.kind}`), x.text]),
  ];
  const missing = diaryMissing(e);
  return (
    <>
      {rows.length > 0 && (
        <ul>
          {rows.map(([name, value], i) => (
            <li key={i}>
              {name}: {value}
            </li>
          ))}
        </ul>
      )}
      {/* starší zápisy podrobnosti neměly, upozornění by u nich jen rušilo */}
      {(e.draft || e.author !== undefined) && missing.length > 0 && (
        <small className="diary-missing">
          {t('diary.missing', { list: missing.map((m) => t(`diary.check.${m}`)).join(', ') })}
        </small>
      )}
    </>
  );
}
