import { NotebookRegular } from '@fluentui/react-icons';
import { useEffect, useRef, useState } from 'react';
import {
  type DiaryEntry,
  type Invoice,
  type SitePlace,
  deleteDiaryEntry,
  diaryMissing,
  siteRecords,
} from '@ed/core';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { attempt } from './attempt';
import { downloadBytes } from '../file';
import { DiaryForm } from './DiaryForm';
import { DiaryPhoto } from './DiaryPhoto';
import { DiaryPhotos } from './DiaryPhotos';
import { Inspections } from './Inspections';
import { entryRows, placeText } from './siteText';
import { SiteCard } from './SiteCard';
import { SiteCosts } from './SiteCosts';
import { SiteLabels } from './SiteLabels';
import { SiteOverview } from './SiteOverview';
import { SiteStages } from './SiteStages';
import { type DiaryDraft, clearDraft, loadDraft } from './diaryDraft';
import './diary.css';

const billLabel = (i: Invoice) =>
  i.supplier +
  ' · ' +
  i.number +
  ' · ' +
  (i.amount / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
/** Deník stavby; s `place` jen záznamy ke stěně nebo místnosti. */
export function SiteDiary({ disabled, place }: { disabled?: boolean; place?: SitePlace }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const found = place && siteRecords(project, place);
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, edit] = useState<Draft>(null);
  const [busy, setBusy] = useState(false);
  const projectId = project.id;
  function cancel() {
    if (busy) return;
    if (editing) {
      if (window.confirm('Zahodit rozepsaný zápis?')) {
        if (editing !== 'site') void clearDraft(projectId);
        edit(null);
      }
    } else ref.current?.close();
  }
  return (
    <>
      <button
        className={place ? undefined : 'buildings-link'}
        data-mcp-private={place ? '' : undefined}
        data-testid={place ? 'site-records' : undefined}
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        {found ? (
          t('site.records', { n: found.photos.length + found.inspections.length })
        ) : (
          <>
            <NotebookRegular aria-hidden /> {t('diary.title')}
          </>
        )}
      </button>
      <dialog
        className="site-diary"
        data-mcp-private=""
        aria-label="Stavební deník"
        ref={ref}
        onKeyDown={(e) => e.stopPropagation()}
        onCancel={(e) => {
          // React předá i událost ze soupisu otevřeného uvnitř deníku
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          cancel();
        }}
        onClose={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
      >
        {open && (
          <Diary
            place={place}
            editing={editing}
            edit={edit}
            busy={busy}
            setBusy={setBusy}
            cancel={cancel}
          />
        )}
      </dialog>
    </>
  );
}
type Draft = DiaryEntry | 'new' | 'photo' | 'site' | 'draft' | null;
const TABS = ['entries', 'photos', 'inspections', 'stages', 'costs', 'labels'] as const;
function Diary({
  place: from,
  editing,
  edit,
  busy,
  setBusy,
  cancel,
}: {
  place: SitePlace | undefined;
  editing: Draft;
  edit: (d: Draft) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  cancel: () => void;
}) {
  const { t } = useTranslation();
  const { project, assets } = useProjectStore();
  const entries = project.diary ?? [],
    bills = project.invoices ?? [];
  const [query, search] = useState('');
  const [tab, setTab] = useState<(typeof TABS)[number]>(from ? 'photos' : 'entries');
  const [place, setPlace] = useState<SitePlace>(from ?? {});
  const [problem, setProblem] = useState('');
  const [newTask, setNewTask] = useState(false);
  /** Zápis, který zůstal rozepsaný, když se stránka zavřela. */
  const [saved, setSaved] = useState<DiaryDraft | null>(null);
  const projectId = project.id;
  const blank = !project.diary && !Object.keys(project.walls).length;
  useEffect(() => {
    if (editing) return;
    let on = true;
    void loadDraft(projectId, blank).then((d) => on && setSaved(d ?? null));
    return () => {
      on = false;
    };
  }, [editing, projectId, blank]);
  /** Nový text by přepsal rozepsaný zápis, proto se na něj napřed zeptá. */
  const start = (d: Draft) => {
    if (saved && !window.confirm(t('diary.draftReplace'))) return;
    setSaved(null);
    edit(d);
  };
  const filtered = Object.keys(place).length > 0;
  const here = filtered ? new Set(siteRecords(project, place).entries.map((e) => e.id)) : null;
  const resumed = editing === 'draft' ? saved : null;
  const current =
    typeof editing === 'string'
      ? (entries.find((e) => e.id === resumed?.entry.id) ?? null)
      : editing;
  const done = () => {
    edit(null);
    search('');
  };
  const list = entries
    .filter((e) => !here || here.has(e.id))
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
          resumed={resumed}
          pickPhoto={editing === 'photo'}
          busy={busy}
          setBusy={setBusy}
          billLabel={billLabel}
          done={done}
        />
      ) : (
        <>
          <div className="diary-quick" role="tablist">
            {TABS.map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                className={tab === k ? 'primary' : undefined}
                onClick={() => {
                  setNewTask(false);
                  setTab(k);
                }}
              >
                {t(`diary.tab.${k}`)}
              </button>
            ))}
            <button onClick={() => edit('site')}>{t('site.title')}</button>
            <button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setProblem('');
                import('../export/diary-pdf')
                  .then((m) => m.diaryPdf(project, assets, t))
                  .catch(() => setProblem(t('diary.pdfError')))
                  .finally(() => setBusy(false));
              }}
            >
              {t('diary.pdf')}
            </button>
          </div>
          {filtered && (
            <p>
              {t('site.only', { place: placeText(project, place, t) })}{' '}
              <button onClick={() => setPlace({})}>{t('site.showAll')}</button>
            </p>
          )}
          {problem && <p role="alert">{problem}</p>}
          {saved && (
            <div className="diary-bar diary-missing" data-testid="diary-unsaved">
              <span>
                {t('diary.unsaved', { at: new Date(saved.savedAt).toLocaleString('cs-CZ') })}
              </span>
              <span>
                <button className="primary" onClick={() => edit('draft')}>
                  {t('diary.resume')}
                </button>{' '}
                <button
                  onClick={() => {
                    if (!window.confirm(t('diary.dropAsk'))) return;
                    void clearDraft(projectId);
                    setSaved(null);
                  }}
                >
                  {t('diary.drop')}
                </button>
              </span>
            </div>
          )}
          {tab === 'photos' && (
            <DiaryPhotos
              place={place}
              onEntry={(id) => start(entries.find((e) => e.id === id) ?? null)}
            />
          )}
          {tab === 'costs' && <SiteCosts />}
          {tab === 'labels' && <SiteLabels />}
          {tab === 'stages' && <SiteStages newTask={newTask} />}
          {tab === 'inspections' && <Inspections place={place} />}
          {tab === 'entries' && (
            <>
              {!filtered && (
                <SiteOverview
                  onEntry={(photo) => start(photo ? 'photo' : 'new')}
                  onTask={() => {
                    setNewTask(true);
                    setTab('stages');
                  }}
                  onStages={() => setTab('stages')}
                  onInspections={() => setTab('inspections')}
                />
              )}
              <div className="diary-bar">
                <input
                  type="search"
                  aria-label="Hledat v deníku"
                  placeholder="Hledat práce, firmu nebo fakturu"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {filtered && (
                  <button className="primary" onClick={() => start('new')}>
                    {t('overview.addEntry')}
                  </button>
                )}
              </div>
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
                      {new Date(e.date + 'T12:00').toLocaleDateString('cs-CZ', {
                        dateStyle: 'full',
                      })}
                    </strong>
                    <div>
                      <button onClick={() => start(e)}>Upravit</button>{' '}
                      <button
                        onClick={() => {
                          if (
                            window.confirm(
                              'Smazat zápis včetně fotografií? Faktury zůstanou v projektu.',
                            )
                          )
                            setProblem(attempt(deleteDiaryEntry({ id: e.id })) ?? '');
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
              <small>{t('diary.notLegal')}</small>
            </>
          )}
        </>
      )}
    </>
  );
}

function EntryDetails({ entry: e }: { entry: DiaryEntry }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const rows = entryRows(e, project, t);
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
