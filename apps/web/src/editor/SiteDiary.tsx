import { useEffect, useState } from 'react';
import {
  type DiaryEntry,
  type Id,
  type Invoice,
  type SitePlace,
  defectsAt,
  deleteDiaryEntry,
  diaryHours,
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
import { LazyPart } from './LazyPart';
import { Budget } from './RoomBudgetButton';
import { SiteCosts } from './SiteCosts';
import { SiteLabels } from './SiteLabels';
import { SiteOverview } from './SiteOverview';
import { SiteStages } from './SiteStages';
import { type DiaryDraft, clearDraft, loadDraft } from './diaryDraft';
import './diary.css';
import { Action, Switcher } from '../ui/controls';
import { useEnabled } from '../professions';
import { Window, WindowSlot } from '../ui/window';
import { FilterBar, matches } from '../ui/filter';
import {
  type AreaAt,
  type BudgetAt,
  SITE_TABS,
  type SiteTab,
  openArea,
  useNavStore,
} from '../navigate';
import { useSiteTabs } from '../access';
import { Contacts } from './Contacts';
import { Contracts } from './Contracts';
import { Defects } from './Defects';
import { HouseCare } from './HouseCare';
import { Tenders } from './Tenders';
import { EntryLinks } from './EntryLinks';

const billLabel = (i: Invoice) =>
  i.supplier +
  ' · ' +
  i.number +
  ' · ' +
  (i.amount / 100).toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' });
/** Tlačítko do Řízení; s `place` otevře okno jen se záznamy ke stěně nebo místnosti. */
export function SiteDiary({
  disabled,
  place,
  label,
}: {
  disabled?: boolean;
  place?: SitePlace;
  /** Vlastní popisek; bez něj je to volba oblasti Řízení. */
  label?: string;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const current = useProjectStore((s) => s.mainView === 'site' && !s.home);
  const found = place && siteRecords(project, place);
  const [open, setOpen] = useState(false);
  const site = useEnabled('site');
  if (!site) return null;
  return (
    <>
      <button
        data-mcp-skip={place ? undefined : ''}
        data-mcp-private={place ? '' : undefined}
        data-testid={place ? 'site-records' : label ? undefined : 'area-site'}
        {...(!place && !label && current && { 'aria-current': 'page' as const })}
        disabled={disabled}
        onClick={() => (place ? setOpen(true) : openSite())}
      >
        {found
          ? t('site.records', {
              n: found.photos.length + found.inspections.length + defectsAt(project, place).length,
            })
          : (label ?? t('area.site'))}
      </button>
      {open && <DiaryWindow place={place} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Rozepsaný formulář Řízení, společný pro stránku i okno. */
function useDraft() {
  const { t } = useTranslation();
  const projectId = useProjectStore((s) => s.project.id);
  const [editing, edit] = useState<Draft>(null);
  const [busy, setBusy] = useState(false);
  /** Rozepsaná poptávka, nabídka nebo etapa. */
  const [dirty, setDirty] = useState(false);
  const title = t(
    editing === 'site'
      ? 'site.title'
      : editing && typeof editing === 'object'
        ? 'diary.edit'
        : editing
          ? 'diary.new'
          : 'manage.title',
  );
  /** Zahodí po potvrzení rozepsaný zápis nebo kartu. */
  const leave = () => {
    if (!editing || !window.confirm(t('diary.leaveForm'))) return;
    if (editing !== 'site') void clearDraft(projectId);
    edit(null);
  };
  return { editing, edit, busy, setBusy, dirty, setDirty, title, leave };
}

/**
 * Řízení stavby jako stránka. Po odchodu jinam zůstane skrytá, takže rozepsaný formulář,
 * záložka i hledání počkají na návrat.
 */
export function SitePage({ hidden }: { hidden: boolean }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const open = useNavStore((s) => s.sitePage);
  const form = useDraft();
  // rozepsaný zápis se ukládá průběžně, karta stavby ani ostatní formuláře ne
  const [tab, setTab] = useState<SiteTab>((open && tabOf(open.at)) ?? 'overview');
  useEffect(() => useNavStore.setState({ siteTab: tab }), [tab]);
  // rozpočet smí ovládat i klient MCP, zbytek stránky ne
  const secret = tab !== 'budget' || !!form.editing;
  const unsaved = form.dirty || form.editing === 'site';
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
  if (!open) return null;
  return (
    <div className="site-page" hidden={hidden}>
      <section
        className={secret ? 'site-diary' : 'site-frame'}
        {...(secret && { 'data-mcp-private': '', 'data-mcp-page': '' })}
        aria-label={t('manage.title')}
      >
        <div className="site-page-head">
          <div>
            <small>{project.name}</small>
            <h2>{form.title}</h2>
          </div>
          {form.editing && (
            <Action disabled={form.busy} onClick={form.leave}>
              {t('invoice.cancel')}
            </Action>
          )}
        </div>
        <Diary
          place={undefined}
          at={open.at}
          visit={open.n}
          tab={tab}
          setTab={setTab}
          tabs={SITE_TABS}
          hidden={hidden}
          {...form}
        />
      </section>
    </div>
  );
}

/** Okno se záznamy místa nebo se zápisem, ke kterému vedl odkaz z dokladu. */
export function DiaryWindow({
  place,
  entryId,
  onClose,
}: {
  place?: SitePlace | undefined;
  entryId?: Id | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const form = useDraft();
  const [tab, setTab] = useState<SiteTab>(place ? 'photos' : 'entries');
  const { editing, busy, dirty, title } = form;
  function cancel() {
    if (busy || (dirty && !window.confirm(t('tender.leave')))) return;
    if (editing) form.leave();
    else onClose();
  }
  return (
    <Window
      className="site-diary manage"
      data-mcp-private=""
      label={t('manage.title')}
      heading={
        <div>
          <small>{project.name}</small>
          <h2>{title}</h2>
        </div>
      }
      kind={editing ? 'draft' : 'live'}
      busy={busy}
      closeLabel={editing ? t('invoice.cancel') : undefined}
      onRequest={cancel}
      onClose={onClose}
    >
      <Diary
        place={place}
        at={{ kind: 'site', entryId }}
        visit={0}
        tab={tab}
        setTab={setTab}
        tabs={WINDOW_TABS}
        {...form}
      />
    </Window>
  );
}
/** Rozpočet má pro místo ve výkresu vlastní okno. */
const WINDOW_TABS = SITE_TABS.filter((k) => k !== 'budget');
/** Část stránky, kterou odkaz žádá. */
const tabOf = (at: AreaAt): SiteTab | undefined =>
  at.kind === 'budget' ? 'budget' : (at.tab ?? (at.entryId ? 'entries' : undefined));
const WHOLE: BudgetAt = { kind: 'budget', tab: 'summary', scope: 'all' };

const openSite = () => openArea({ kind: 'site' });
type Draft = DiaryEntry | 'new' | 'photo' | 'site' | 'draft' | null;
function Diary({
  place: from,
  at,
  visit,
  tab: wanted,
  setTab,
  tabs: all,
  hidden,
  dirty,
  setDirty,
  editing,
  edit,
  busy,
  setBusy,
}: {
  place: SitePlace | undefined;
  at: AreaAt;
  /** Pořadí otevření; nové přepne na vyžádanou část. */
  visit: number;
  tab: SiteTab;
  setTab: (tab: SiteTab) => void;
  tabs: readonly SiteTab[];
  hidden?: boolean;
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  editing: Draft;
  edit: (d: Draft) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
}) {
  const { t } = useTranslation();
  const tabs = useSiteTabs(all);
  const tab = tabs.includes(wanted) ? wanted : tabs[0]!;
  const { project, assets } = useProjectStore();
  const entries = project.diary ?? [],
    bills = project.invoices ?? [];
  const [query, search] = useState('');
  const entryId = at.kind === 'site' ? at.entryId : undefined;
  /** Kde je otevřený rozpočet; nové číslo ho otevře znovu. */
  const [budget, setBudget] = useState({ n: visit, at: at.kind === 'budget' ? at : WHOLE });
  /** Části s penězi: zápis deníku ani karta stavby k nim nepatří. */
  const money = ['tenders', 'contracts', 'contacts', 'budget', 'costs'].includes(tab);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const next = tabOf(at);
    // rozepsaný formulář má přednost, odkaz ho nesmí zahodit
    if (!visit || !next || !tabs.includes(next) || dirty || editing) return;
    setTab(next);
    if (at.kind === 'budget') setBudget({ n: visit, at });
    // jen při novém otevření, ne po každé změně formuláře
  }, [visit]);
  const [place, setPlace] = useState<SitePlace>(from ?? {});
  const [problem, setProblem] = useState('');
  const [newTask, setNewTask] = useState(false);
  /** Poptávka, ze které se zakládá smlouva. */
  const [contractFrom, setContractFrom] = useState<Id | null>(null);
  /** Zápis, který zůstal rozepsaný, když se stránka zavřela. */
  const [saved, setSaved] = useState<DiaryDraft | null>(null);
  const projectId = project.id;
  const hours = diaryHours(entries);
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
    // uložený zápis se hned ukáže v deníku
    if (editing !== 'site' && tab === 'overview') setTab('entries');
    edit(null);
    search('');
  };
  useEffect(() => {
    if (entryId) document.getElementById(`entry-${entryId}`)?.scrollIntoView({ block: 'center' });
  }, [entryId, visit, tab]);
  const list = entries
    .filter((e) => !here || here.has(e.id))
    .filter((e) =>
      matches(
        query,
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
      ),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <>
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
          <Switcher
            kind="tabs"
            label={t('manage.title')}
            value={tab}
            options={tabs.map((k) => [k, t(`manage.tab.${k}`)] as const)}
            // klient MCP smí na stránce jen do rozpočtu, který otevřel uživatel
            secret={tabs}
            onChange={(k) => {
              if (dirty && !window.confirm(t('tender.leave'))) return;
              setDirty(false);
              setNewTask(false);
              setContractFrom(null);
              setTab(k);
            }}
          />
          {/* rozepsaná nabídka by se odchodem na kartu nebo zápis ztratila */}
          {!dirty && !money && (
            <div className="diary-quick">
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
          )}
          {filtered && (
            <p>
              {t('site.only', { place: placeText(project, place, t) })}{' '}
              <button onClick={() => setPlace({})}>{t('site.showAll')}</button>
            </p>
          )}
          {problem && <p role="alert">{problem}</p>}
          {saved && !dirty && !money && (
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
          {tab === 'overview' && (
            <SiteOverview
              onEntry={(photo) => start(photo ? 'photo' : 'new')}
              onTask={() => {
                setNewTask(true);
                setTab('stages');
              }}
              onOpen={setTab}
            />
          )}
          {tab === 'tenders' && (
            <Tenders
              onDirty={setDirty}
              onContract={(tenderId) => {
                setContractFrom(tenderId);
                setTab('contracts');
              }}
            />
          )}
          {tab === 'contracts' && (
            <Contracts
              onDirty={setDirty}
              from={contractFrom}
              onStarted={() => setContractFrom(null)}
            />
          )}
          {tab === 'contacts' && <Contacts onDirty={setDirty} onOpen={setTab} />}
          {tab === 'photos' && (
            <DiaryPhotos
              place={place}
              onEntry={(id) => start(entries.find((e) => e.id === id) ?? null)}
            />
          )}
          {/* skrytá stránka by výkaz přepočítávala při každé změně výkresu */}
          {tab === 'budget' && (!hidden || dirty) && (
            <div className="elevation budget">
              <div className="ui-window-slot" ref={setSlot} />
              <WindowSlot value={slot}>
                <LazyPart>
                  <Budget
                    key={budget.n}
                    id={budget.at.scope}
                    entityId={budget.at.entityId}
                    tab={budget.at.tab}
                    item={budget.at.item}
                    invoiceId={budget.at.invoiceId}
                    onPlace={(to) =>
                      setBudget(({ n }) => ({
                        n,
                        at: { ...WHOLE, entityId: budget.at.entityId, ...to },
                      }))
                    }
                    dirty={dirty}
                    onDirty={setDirty}
                  />
                </LazyPart>
              </WindowSlot>
            </div>
          )}
          {tab === 'costs' && <SiteCosts onDirty={setDirty} />}
          {tab === 'labels' && <SiteLabels />}
          {tab === 'stages' && <SiteStages newTask={newTask} onDirty={setDirty} />}
          {tab === 'inspections' && <Inspections place={place} />}
          {tab === 'defects' && (
            <Defects
              place={place}
              onDirty={setDirty}
              onOpen={setTab}
              start={at.kind === 'site' && !dirty ? at.defect : undefined}
            />
          )}
          {tab === 'care' && <HouseCare place={place} onDirty={setDirty} />}
          {tab === 'entries' && (
            <>
              <div className="diary-bar">
                <FilterBar
                  label={t('diary.search')}
                  hint={t('diary.searchHint')}
                  query={query}
                  onQuery={search}
                  shown={list.length}
                  total={entries.length}
                />
                <button className="primary" onClick={() => start('new')}>
                  {t('overview.addEntry')}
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
              {!list.length && <p>{t(entries.length ? 'diary.noMatch' : 'diary.first')}</p>}
              {list.map((e) => (
                <article
                  key={e.id}
                  id={`entry-${e.id}`}
                  data-shown={e.id === entryId ? '' : undefined}
                >
                  <div className="diary-bar">
                    <strong>
                      {new Date(e.date + 'T12:00').toLocaleDateString('cs-CZ', {
                        dateStyle: 'full',
                      })}
                    </strong>
                    <div>
                      <button onClick={() => start(e)}>{t('inspection.edit')}</button>{' '}
                      <button
                        onClick={() => {
                          if (window.confirm(t('diary.deleteAsk')))
                            setProblem(attempt(deleteDiaryEntry({ id: e.id })) ?? '');
                        }}
                      >
                        {t('action.delete')}
                      </button>
                    </div>
                  </div>
                  {e.draft && <strong className="diary-draft">{t('diary.draft')}</strong>}
                  <small>
                    {[e.author, e.crew, e.weather, e.siteState].filter(Boolean).join(' · ')}
                  </small>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{e.work}</p>
                  <EntryDetails entry={e} />
                  <EntryLinks entry={e} />
                  <div className="diary-images">
                    {e.photos.map((key) => (
                      <DiaryPhoto key={key} bytes={assets[key]} />
                    ))}
                  </div>
                  {bills
                    .filter((i) => e.invoiceIds.includes(i.id))
                    .map((i) => (
                      <div key={i.id}>
                        {t('diary.bill')}{' '}
                        <button
                          className="linklike"
                          data-testid="entry-invoice"
                          onClick={() =>
                            openArea({
                              kind: 'budget',
                              tab: 'invoices',
                              scope: 'all',
                              invoiceId: i.id,
                            })
                          }
                        >
                          {billLabel(i)}
                        </button>{' '}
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
                            {t('invoice.download')}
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
