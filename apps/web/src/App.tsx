import { fillModels } from './modelStore';
import { StartProject } from './StartProject';
import { EquipmentCatalog } from './editor/EquipmentPanel';
import { type Point, renameProject, restrictedModels } from '@ed/core';
import { EdcError, loadEdc, saveEdc, usedAssets } from '@ed/io';
import { Logo } from './ui/Logo';
import { theme } from './ui/theme';
import { Button, FluentProvider, Tooltip } from '@fluentui/react-components';
import { ArrowRedoRegular, ArrowUndoRegular } from '@fluentui/react-icons';
import {
  type ChangeEvent,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { FindingsBar, FindingsToggle } from './editor/FindingsPanel';
import { HelpToggle } from './editor/HelpPanel';
import { LeaveProposal } from './editor/LeaveProposal';
import { useTranslation } from 'react-i18next';
import {
  type SetAsideProject,
  type DocumentData,
  type SavedDocument,
  StaleProject,
  UnreadableProject,
  keepStorage,
  loadAutosave,
  loadCatalogLibrary,
  loadSetAside,
  settleSetAside,
  saveDocument,
} from './autosave';
import { findLabel } from './siteLabels';
import {
  DamagedBackup,
  autoBackup,
  backupActions,
  createBackup,
  latestUsableBackup,
  readBackup,
} from './backups';
import type { BackupMeta } from './db';
import { downloadBom } from './bom-export';
import { useNavStore } from './navigate';
import { setOnSite, useOnSite } from './onSite';
import { ShareBar } from './SharePeople';
import { useShareWatch } from './shareState';
import { OnSiteBar, OnSiteNav, OnSitePlan } from './editor/OnSite';
import { SitePage } from './editor/SiteDiary';
import { AreaWindows } from './editor/AreaWindows';
import { BackBar, BackToView, LightingWindow, useTargetRow } from './editor/Related';
import { SimpleMode } from './editor/SelectionCard';
import { SidePanel } from './SidePanel';
import { NARROW, showPanel } from './layout';
import { HomePage } from './HomePage';
import { useCatalog } from './catalog';
import { CatalogCsv, CatalogPanel } from './editor/CatalogPanel';
import { ProjectGuide, Welcome, RoomList } from './editor/ProjectGuide';
import { ModelWorkspace } from './editor/BuildingPreview';
import { Editor } from './editor/Editor';
import { FloorPanel, FloorTabs, PropertiesPanel, ToolOptions } from './editor/Panels';
import { BugReport } from './BugReport';
import { appActions } from './functions';
import { HistoryButton } from './HistoryPanel';
import { historyName } from './historyText';
import { ObjectMenu } from './editor/ObjectMenu';
import { removeObjects, selectedTargets } from './objectActions';
import { Favorites } from './QuickSearch';
import { useModules, useEnabled } from './professions';
import { Ribbon } from './Ribbon';
import {
  ServiceCatalog,
  ToolCatalog,
  hasRibbonGallery,
  hasToolCatalog,
} from './editor/ToolCatalog';
import { ReviewPanel } from './editor/ReviewPanel';
import { AutoRoutePanel } from './editor/AutoRoutePanel';
import { ProposalPanel } from './editor/ProposalPanel';
import {
  AlarmView,
  CablesView,
  CircuitsView,
  KnxView,
  PanelView,
  RackView,
  PlotView,
  DrawingsView,
  RingView,
  FoundationView,
  Topology,
} from './editor/SecondaryView';
import { FindingsPanel } from './editor/FindingsPanel';
import { HelpPanel } from './editor/HelpPanel';
import { downloadBytes, projectFileName } from './file';
import { ignoresProjectShortcuts, isPlanShortcutTarget } from './shortcuts';
import { newProject, useProjectStore } from './store';

import { ProjectLibrary } from './ProjectLibrary';
import { Notice } from './ui/controls';

const ImportDialog = lazy(() =>
  import('./import/ImportDialog').then((m) => ({ default: m.ImportDialog })),
);
const DxfDevicesDialog = lazy(() =>
  import('./import/DxfDevicesDialog').then((m) => ({ default: m.DxfDevicesDialog })),
);

export function App() {
  const { t } = useTranslation();
  const store = useProjectStore();
  const { project, canUndo, canRedo, dispatch, undo, redo, replace, assets, tool, setTool } = store;
  const [nameDraft, setNameDraft] = useState(project.name);
  const [message, setMessage] = useState<{
    kind: 'error' | 'info';
    text: string;
    /** Kvůli hlášení se sbalený panel neotevře. */
    quiet?: boolean;
  } | null>(null);
  const [wizard, setWizard] = useState(false);
  const [simple, setSimple] = useState(() => {
    try {
      return localStorage.getItem('ed.simple') === '1';
    } catch {
      return false;
    }
  });
  const changeMode = (value: boolean) => {
    setSimple(value);
    if (value) store.setMainView('plan');
    try {
      localStorage.setItem('ed.simple', value ? '1' : '0');
    } catch {
      /* Volba platí pro tuto relaci. */
    }
  };
  const [wizardName, setWizardName] = useState('');
  const launch = (name = '') => {
    setWizardName(name);
    setWizard(true);
  };
  const wiringEnabled = useEnabled('wiring');
  const buildingEnabled = useEnabled('plan');
  const profession = useModules((s) => s.active);
  const home = useProjectStore((s) => s.home);
  const setHome = useProjectStore((s) => s.setHome);
  /** Režim na stavbě ustoupí jen stránce Domů. */
  const onSite = useOnSite((s) => s.on) && !home;
  const [backupsShown, setBackupsShown] = useState(false);
  // příští otevření Domů začne přehledem staveb
  useEffect(() => {
    if (home !== 'files') setBackupsShown(false);
  }, [home]);
  const [busy, setBusy] = useState(false);
  const switching = useRef(false);
  /** Běžící přepnutí projektu; otevření souboru na jeho konec počká. */
  const switched = useRef<Promise<void>>(Promise.resolve());
  const pristine = useRef<DocumentData['project'] | null>(null);
  const lastSaved = useRef<DocumentData | null>(null);
  const [saveState, setSaveState] = useState<'blank' | 'saving' | 'saved' | 'unsaved'>('blank');
  const stored = saveState === 'saved';
  useEffect(() => {
    if (stored) void keepStorage();
  }, [stored]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [backupFailed, setBackupFailed] = useState(false);
  /** Poslední otevřená stavba nešla načíst; `backup` je její nejnovější použitelná záloha. */
  const [broken, setBroken] = useState<{ name: string; backup: BackupMeta | null } | null>(null);
  const [session, setSession] = useState(0);
  const [ready, setReady] = useState(false);
  /** Soubor vybraný dřív, než se aplikace načetla. */
  const early = useRef<File | null>(null);
  const [setAside, setSetAside] = useState<SetAsideProject | null>(null);
  const [picks, setPicks] = useState<Point[]>([]);
  const catalogInput = useRef<HTMLInputElement>(null);
  const openCatalog = () => {
    if (mainView !== 'plan') store.setMainView('plan');
    catalogInput.current?.click();
  };
  const floorSettings = useNavStore((s) => s.floorSettings);
  const toggleFloorSettings = () => {
    if (floorSettings && (tool === 'align' || tool === 'calibrate')) {
      setPicks([]);
      setTool('select');
    }
    useNavStore.setState({ floorSettings: !floorSettings });
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const mcpDialog = useRef<HTMLDialogElement>(null);
  const save = () =>
    run(() => {
      const used = usedAssets(project, assets);
      // model bez práva na předání zůstává jen v osobní knihovně prohlížeče
      const kept = restrictedModels(project);
      for (const m of kept) delete used[m.assetId];
      downloadBytes(saveEdc(project, { assets: used }), projectFileName(project.name));
      if (kept.length)
        setMessage({
          kind: 'info',
          text: t('models.notPacked', { list: kept.map((m) => m.name).join(', ') }),
        });
    });
  useEffect(() => {
    appActions.save = save;
    appActions.openFile = () => fileInput.current?.click();
    appActions.wizard = () => launch();
  });
  const models = project.visual?.models;
  useEffect(() => void fillModels(), [session, models]);
  const lastDone = store.history.past.at(-1);
  const lastUndone = store.history.future.at(-1);
  const undoName = lastDone && historyName(lastDone);
  const redoName = lastUndone && historyName(lastUndone);
  const [toolsHost, setToolsHost] = useState<HTMLDivElement | null>(null);
  const [legendHost, setLegendHost] = useState<HTMLDivElement | null>(null);
  const canvasBox = useRef<HTMLDivElement>(null);
  const size = useSize(canvasBox);
  const { catalog } = useCatalog();
  const setLibrary = useProjectStore((s) => s.setLibrary);
  const mainView = useProjectStore((s) => s.mainView);
  const modelContext = JSON.stringify([
    session,
    profession,
    home,
    onSite,
    mainView,
    tool,
    project.id,
  ]);
  const model3 = useNavStore((s) => s.model3);
  const lastContext = useRef({ modelContext, model3 });
  useLayoutEffect(() => {
    const last = lastContext.current;
    // 3D otevřené týmž krokem, který pohled změnil (Základy → Ukázat ve 3D), zůstane.
    if (last.modelContext !== modelContext && last.model3 === model3)
      useNavStore.setState({ model3: null });
    lastContext.current = { modelContext, model3 };
  }, [modelContext, model3]);
  const commandError = useProjectStore((s) => s.commandError);
  const proposalOpen = useProjectStore((s) => s.proposalOpen);
  const autoRouteOpen = useProjectStore((s) => s.autoRouteOpen);
  const importOpen = useProjectStore((s) => s.importOpen);
  const setImportOpen = useProjectStore((s) => s.setImportOpen);
  const devicesFrom = useProjectStore((s) => s.devicesFrom);
  const setDevicesFrom = useProjectStore((s) => s.setDevicesFrom);
  useEffect(() => {
    void loadCatalogLibrary().then(setLibrary);
  }, [setLibrary]);

  const fresh = useCallback(
    () => newProject(t('project.defaultName'), t('floor.defaultName', { n: 1 })),
    [t],
  );

  // start: obnova z automatického uložení, jinak nový projekt
  useEffect(() => {
    let active = true;
    void loadAutosave().then((saved) => {
      if (!active) return;
      if (saved.status === 'ok') {
        lastSaved.current = saved.doc;
        setSaveState('saved');
        replace(saved.doc.project, saved.doc.assets);
        setMessage({ kind: 'info', text: t('autosave.restored'), quiet: true });
      } else {
        const initial = fresh();
        pristine.current = initial;
        replace(initial);
        if (saved.status === 'unavailable') setSaveError(t('autosave.unavailable'));
        if (saved.status === 'unreadable')
          void latestUsableBackup(saved.projectId)
            .catch(() => null)
            .then((backup) => {
              if (active) setBroken({ name: saved.name, backup });
            });
      }
      setReady(true);
      void loadSetAside().then(setSetAside);
    });
    return () => {
      active = false;
    };
  }, [replace, fresh, t]);

  useEffect(() => {
    if (ready && simple) useProjectStore.getState().requestFit();
  }, [ready, simple, session]);

  // telefon načetl štítek s QR kódem: vybrat prvek a adresu vyčistit, ať se to při obnovení neopakuje
  useEffect(() => {
    if (!ready) return;
    const store = useProjectStore.getState();
    const found = findLabel(store.project, location.search);
    if (!found) return;
    history.replaceState(null, '', location.pathname);
    if (found === 'missing') {
      setMessage({ kind: 'info', text: t('labels.missing') });
      return;
    }
    store.setMainView('plan');
    store.setFloor(found.floorId);
    store.select(found.selection);
    if (found.point) store.requestFocus([found.point]);
  }, [ready, t]);

  // karta prohlížeče: nejdřív stavba, pak aplikace
  useEffect(() => {
    document.title = [project.name.trim(), t('app.title')].filter(Boolean).join(' · ');
  }, [project.name, t]);
  useTargetRow();
  useShareWatch(ready, saveState === 'saved', project);
  // co teď panel vpravo vyžaduje, se ukáže i po jeho sbalení
  const attention =
    !home && ((!!message && !message.quiet) || proposalOpen || autoRouteOpen || floorSettings);
  useEffect(() => {
    if (attention) showPanel('right');
  }, [attention]);
  // na úzké obrazovce je otevřený jeden panel: nástroj s katalogem ukáže ten levý
  useEffect(() => {
    if (window.innerWidth < NARROW && (tool === 'device' || tool === 'equipment'))
      showPanel('left');
  }, [tool]);

  // hlášení se týká pohledu, ve kterém vzniklo
  useEffect(() => {
    const { gone } = useNavStore.getState();
    setMessage(gone ? { kind: 'info', text: t('related.gone') } : null);
    if (gone) useNavStore.setState({ gone: false });
  }, [mainView, t]);

  const storageError = useCallback(
    (error: unknown) => {
      if (error instanceof UnreadableProject) {
        // otevíraná stavba je poškozená, rozpracovaný výkres je v pořádku
        setSaveError(t('buildings.unreadable'));
        return;
      }
      setSaveState('unsaved');
      setSaveError(t(error instanceof StaleProject ? 'buildings.conflict' : 'buildings.failed'));
    },
    [t],
  );
  /** Po každém uložení: upozornit na nenačitelný projekt, jinak případně založit zálohu. */
  const afterSave = useCallback(
    (doc: SavedDocument) => {
      setSaveError(doc.readable ? null : t('autosave.notReadable'));
      if (!doc.readable) return;
      void autoBackup(doc).then(
        () => setBackupFailed(false),
        () => setBackupFailed(true),
      );
    },
    [t],
  );
  useLayoutEffect(() => {
    if (!ready || busy) return;
    if (lastSaved.current?.project === project && lastSaved.current.assets === assets) return;
    if (pristine.current === project && !lastSaved.current && !Object.keys(assets).length) {
      setSaveState('blank');
      return;
    }
    lastSaved.current = null;
    let active = true;
    setSaveState('saving');
    const timer = setTimeout(() => {
      if (switching.current) return;
      pristine.current = null;
      void saveDocument({ project, assets }).then(
        (doc) => {
          if (!active) return;
          lastSaved.current = doc;
          setSaveState('saved');
          afterSave(doc);
        },
        (error) => {
          if (active) storageError(error);
        },
      );
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ready, busy, project, assets, storageError, afterSave]);

  useEffect(() => {
    if (saveState !== 'saving' && saveState !== 'unsaved' && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveState, busy]);

  const switchTo = async (next: DocumentData | string) => {
    if (!ready || switching.current) return false;
    switching.current = true;
    let done = () => {};
    switched.current = new Promise((resolve) => (done = resolve));
    setBusy(true);
    const { project, assets } = useProjectStore.getState();
    try {
      const doc = await saveDocument(
        { project, assets },
        next,
        project !== pristine.current || Object.keys(assets).length > 0,
      );
      pristine.current = null;
      lastSaved.current = doc;
      replace(doc.project, doc.assets);
      setSession((n) => n + 1);
      useNavStore.setState({ floorSettings: false });
      setPicks([]);
      setSaveState('saved');
      afterSave(doc);
      setMessage(null);
      setHome(null);
      return true;
    } catch (error) {
      storageError(error);
      return false;
    } finally {
      switching.current = false;
      setBusy(false);
      done();
    }
  };

  useLayoutEffect(() => setNameDraft(project.name), [project.name, session]);

  const restoreSetAside = async () => {
    if (!setAside) return;
    const previous = { project, assets };
    if (!(await switchTo(setAside))) return;
    void settleSetAside(previous);
    setSetAside(null);
    setMessage({ kind: 'info', text: t('autosave.setAsideRestored') });
  };

  const backupNow = async () => {
    const { project, assets } = useProjectStore.getState();
    await createBackup({ project, assets }, 'manual');
    setBackupFailed(false);
  };
  /** Obnova zálohy: otevře se jako samostatná stavba, dosavadní zůstane v Moje stavby. */
  const restoreBackup = async (key: string) => {
    const backup = await readBackup(key);
    const { project, assets } = useProjectStore.getState();
    if (project !== pristine.current)
      // Navíc k uložení do Moje stavby, aby šel krok vrátit i přes MCP. Bez něj obnova také platí.
      await createBackup({ project, assets }, 'restore').catch(() => undefined);
    if (!(await switchTo({ project: backup.project, assets: backup.assets })))
      throw Error(t('backup.restoreFailed'));
    setBroken(null);
    setMessage({
      kind: 'info',
      text: [
        t('backup.restored', { date: new Date(backup.meta.savedAt).toLocaleString('cs-CZ') }),
        ...(backup.missing.length
          ? [t('backup.missingAssets', { count: backup.missing.length })]
          : []),
      ].join(' '),
    });
  };
  useEffect(() => {
    backupActions.create = backupNow;
    backupActions.restore = restoreBackup;
  });
  useEffect(() => setPicks([]), [tool, store.floorId]);

  const run = (fn: () => void) => {
    try {
      setMessage(null);
      fn();
    } catch (e) {
      setMessage({ kind: 'error', text: t('error.command', { message: (e as Error).message }) });
    }
  };

  // klávesové zkratky ve stylu CAD
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        switching.current ||
        importOpen ||
        devicesFrom ||
        proposalOpen ||
        ignoresProjectShortcuts(e) ||
        e.altKey
      )
        return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      // Domů výkres zakrývá, mazat a měnit nástroj pod ním nejde
      if (home || onSite) return;
      const planTarget = isPlanShortcutTarget(e);
      // mazání výběru i bez fokusu (např. po opuštění pole), písmenné zkratky jen z půdorysu
      if ((k === 'delete' || k === 'backspace') && !e.ctrlKey && !e.metaKey) {
        if (e.repeat || (mainView === 'plan' && !(planTarget || e.target === document.body)))
          return;
        const targets = selectedTargets();
        if (!targets.length) return;
        e.preventDefault();
        run(() => removeObjects(targets));
        return;
      }
      if (e.ctrlKey || e.metaKey || mainView !== 'plan') return;
      if (!planTarget) return;
      const map: Record<string, typeof tool> = {
        v: 'select',
        w: 'wall',
        o: 'opening',
        r: 'room',
        p: 'device',
        t: 'route',
        s: 'riser',
      };
      const next = Object.hasOwn(map, k) ? map[k] : undefined;
      if (next) {
        if (['wall', 'room', 'opening'].includes(next) && !buildingEnabled) return;
        if (['device', 'riser'].includes(next) && !wiringEnabled) return;
        e.preventDefault();
        setTool(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const commitName = () => {
    if (nameDraft.trim() !== project.name) run(() => dispatch(renameProjectCmd(nameDraft)));
    // odmítnutý název se v poli vrátí na platný
    setNameDraft(useProjectStore.getState().project.name);
  };

  const onOpen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    // obnova uloženého projektu ještě běží a soubor by přepsala; otevře se hned po ní
    if (ready) await openFile(file);
    else early.current = file;
  };
  const openFile = async (file: File) => {
    try {
      const loaded = loadEdc(new Uint8Array(await file.arrayBuffer()));
      // soubor vybraný během přepínání by se jinak tiše zahodil
      while (switching.current) await switched.current;
      if (!(await switchTo(loaded))) return;
      setMessage(
        loaded.migratedFrom === null
          ? null
          : { kind: 'info', text: t('project.migrated', { from: loaded.migratedFrom }) },
      );
    } catch (e) {
      const code = e instanceof EdcError ? e.code : 'unknown';
      setMessage({ kind: 'error', text: t(`io.error.${code}`) });
    }
  };
  useEffect(() => {
    const file = early.current;
    if (!ready || !file) return;
    early.current = null;
    void openFile(file);
  });

  return (
    <FluentProvider theme={theme}>
      {/* třída rozvržení jen na vlastním obalu – FluentProvider ji předává i vrstvám tooltipů */}
      <div className="app" data-simple={simple && mainView === 'plan'} data-onsite={onSite}>
        <a className="skip-workspace" href="#project-workspace">
          {t('app.skipWorkspace')}
        </a>

        <input
          ref={fileInput}
          type="file"
          accept=".edc"
          hidden
          data-testid="open-input"
          onChange={(e) => void onOpen(e)}
        />
        {wizard && (
          <StartProject
            initialName={wizardName || t('project.defaultName')}
            close={() => setWizard(false)}
            busy={busy}
            error={saveError}
            start={(project, mode, basic) => {
              void switchTo({ project, assets: {} }).then((ok) => {
                if (!ok) return;
                setWizard(false);
                changeMode(basic);
                if (mode === 'import') setImportOpen(true);
                else if (mode === 'draw') {
                  setTool('wall');
                  store.setWallDrawing(true);
                } else if (!basic) store.requestFit();
              });
            }}
          />
        )}
        {onSite ? (
          <OnSiteBar saveState={saveState} disabled={!ready || busy} />
        ) : (
          <Ribbon
            titlebar={(areas) => (
              <header className="titlebar">
                <Logo height={30} narrow />
                <div className="project-summary">
                  <input
                    className="project-name"
                    disabled={busy || !ready}
                    aria-label={t('project.name')}
                    value={nameDraft}
                    title={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={commitName}
                    onKeyDown={(e) => e.key === 'Enter' && commitName()}
                  />
                  <span
                    className="save-label"
                    title={t('buildings.' + saveState)}
                    data-state={saveState}
                    data-testid="save-state"
                  >
                    {t('buildings.' + saveState)}
                  </span>
                </div>
                <div className="history-tools">
                  {' '}
                  <Tooltip
                    content={`${undoName ? t('history.undo', { name: undoName }) : t('action.undo')} (Ctrl+Z)`}
                    relationship="description"
                  >
                    <Button
                      appearance="transparent"
                      className="titlebar-btn"
                      icon={<ArrowUndoRegular />}
                      onClick={undo}
                      disabled={!canUndo}
                      aria-keyshortcuts="Control+Z"
                      aria-label={t('action.undo')}
                    />
                  </Tooltip>
                  <Tooltip
                    content={`${redoName ? t('history.redo', { name: redoName }) : t('action.redo')} (Ctrl+Y)`}
                    relationship="description"
                  >
                    <Button
                      appearance="transparent"
                      className="titlebar-btn"
                      icon={<ArrowRedoRegular />}
                      onClick={redo}
                      disabled={!canRedo}
                      aria-keyshortcuts="Control+Y"
                      aria-label={t('action.redo')}
                    />
                  </Tooltip>
                  <HistoryButton disabled={!ready || busy} />
                </div>
                {areas}
                <button
                  type="button"
                  className="findings-toggle onsite-enter"
                  data-testid="onsite-enter"
                  disabled={!ready || busy}
                  onClick={() => setOnSite(true)}
                >
                  {t('onsite.title')}
                </button>
                <FindingsToggle />
                <HelpToggle />
                <BugReport />
              </header>
            )}
            favorites={<Favorites simple={simple} disabled={!ready || busy} />}
            simple={simple && mainView === 'plan'}
            onFull={() => changeMode(false)}
            disabled={!ready || busy}
            mcpDialog={mcpDialog}
            wizard={() => launch()}
            file={{
              onSave: save,
              onBom: () =>
                run(() => {
                  if (!downloadBom(project, catalog, t))
                    setMessage({ kind: 'info', text: t('bom.empty') });
                }),
            }}
          />
        )}
        <LeaveProposal />
        <ShareBar disabled={!ready || busy} open={switchTo} />
        {importOpen && (
          <Suspense fallback={null}>
            <ImportDialog onClose={() => setImportOpen(false)} />
          </Suspense>
        )}
        {devicesFrom && (
          <Suspense fallback={null}>
            <DxfDevicesDialog initial={devicesFrom} onClose={() => setDevicesFrom(null)} />
          </Suspense>
        )}

        <div className="workspace" inert={busy}>
          <ModelWorkspace />
          {!home && !onSite && !hasRibbonGallery(tool) && mainView === 'plan' && (
            <SidePanel side="left" label={t('app.toolsSidebar')}>
              {tool === 'equipment' ? (
                <EquipmentCatalog />
              ) : hasToolCatalog(tool) ? (
                <ToolCatalog />
              ) : profession === 'water' ||
                profession === 'ventilation' ||
                profession === 'heating' ? (
                <ServiceCatalog area={profession} />
              ) : !wiringEnabled || (simple && tool !== 'device') ? (
                <RoomList />
              ) : (
                <CatalogPanel {...(simple ? { onImport: openCatalog } : {})} />
              )}
            </SidePanel>
          )}
          <main className="main-area" id="project-workspace" tabIndex={-1}>
            {home && (
              <HomePage
                view={home}
                message={message && <Notice kind={message.kind}>{message.text}</Notice>}
                onSave={save}
                onOpenFile={() => fileInput.current?.click()}
                onBackups={() => setBackupsShown(true)}
                onCatalog={openCatalog}
                onDone={() => setHome(null)}
                simple={simple}
                onMode={changeMode}
                onMcp={() => mcpDialog.current?.showModal()}
                files={
                  <ProjectLibrary
                    wizard={launch}
                    current={project}
                    busy={busy}
                    error={saveError}
                    view={backupsShown ? 'backups' : 'projects'}
                    setView={(v) => setBackupsShown(v === 'backups')}
                    backupNow={backupNow}
                    restoreBackup={restoreBackup}
                    close={() => setHome(null)}
                    open={(key) => void switchTo(key)}
                    create={(name) =>
                      void switchTo({
                        project: name
                          ? newProject(name, t('floor.defaultName', { n: 1 }))
                          : fresh(),
                        assets: {},
                      })
                    }
                  />
                }
              />
            )}
            {!home && (
              <div className="nav-bars">
                {mainView === 'plan' ? !onSite && <BackToView /> : <BackBar />}
                <FindingsBar />
                {/* výkres a rozvaděč ukazují odmítnutou změnu samy */}
                {mainView === 'rack' && commandError && (
                  <Notice kind="error">
                    {t('editor.commandRejected', { message: commandError })}
                  </Notice>
                )}
              </div>
            )}
            {!home && mainView === 'topology' && <Topology />}
            {!home && mainView === 'circuits' && <CircuitsView />}
            {!home && mainView === 'knx' && <KnxView />}
            {!home && mainView === 'cables' && <CablesView />}
            {!home && mainView === 'panel' && <PanelView />}
            {!home && (mainView === 'foundation' || mainView === 'earthing') && (
              <FoundationView key={`${session}-${mainView}`} view={mainView} />
            )}
            {!home && mainView === 'plot' && <PlotView key={session} />}
            {!home && mainView === 'drawings' && <DrawingsView key={session} />}
            {!home && mainView === 'ring' && <RingView />}
            {!home && mainView === 'rack' && <RackView />}
            {!home && mainView === 'alarm' && <AlarmView />}
            <SitePage key={`site-${session}`} hidden={!!home || mainView !== 'site'} />
            <LightingWindow />
            <AreaWindows />
            <FindingsPanel />
            <HelpPanel key={project.id} simple={simple} disabled={!ready || busy} />
            <ObjectMenu />

            {onSite && ready && mainView === 'plan' && <OnSitePlan key={session} />}
            <div
              className="canvas"
              ref={canvasBox}
              hidden={!!home || onSite || mainView !== 'plan'}
            >
              {ready && size && !onSite && (
                <Editor
                  legendHost={legendHost}
                  toolsHost={toolsHost}
                  key={session}
                  width={size.width}
                  height={size.height}
                  picks={picks}
                  onPick={(p) => setPicks((ps) => [...ps, p])}
                />
              )}
              {ready && !onSite && mainView === 'plan' && !proposalOpen && (
                <Welcome wizard={() => launch()} onOpen={() => fileInput.current?.click()} />
              )}
            </div>
          </main>
          <SidePanel
            side="right"
            minWidth={proposalOpen || autoRouteOpen ? 320 : 0}
            label={t('app.propertiesSidebar')}
            // vlastnosti patří k výběru na výkresu; jinde jen hlášení
            hidden={!!home || onSite || (mainView !== 'plan' && !message)}
          >
            <CatalogCsv key={session} inputRef={catalogInput} />
            {floorSettings && mainView === 'plan' && (
              <FloorPanel
                key={store.floorId}
                close={toggleFloorSettings}
                picks={picks}
                clearPicks={() => setPicks([])}
              />
            )}
            {/* běžící nástroj, pak výběr; průvodce a legendy je nesmějí vytlačit */}
            <SimpleMode.Provider value={simple}>
              {mainView === 'plan' && proposalOpen && <ProposalPanel />}
              {mainView === 'plan' && !proposalOpen && autoRouteOpen && <AutoRoutePanel />}
              {mainView === 'plan' && !proposalOpen && !autoRouteOpen && <ToolOptions />}
              {mainView === 'plan' && <PropertiesPanel />}
              {mainView === 'plan' && !proposalOpen && !autoRouteOpen && (
                <>
                  {ready && <ProjectGuide simple={simple} />}
                  <ReviewPanel />
                </>
              )}
            </SimpleMode.Provider>
            {!simple && mainView === 'plan' && <div ref={setLegendHost} />}
            {message && <Notice kind={message.kind}>{message.text}</Notice>}
            <p className="meta">
              {t('project.schemaVersion', { version: project.schemaVersion })} ·{' '}
              {t('project.rulesProfile', { profile: project.rulesProfile })}
            </p>
          </SidePanel>
        </div>
        {onSite && <OnSiteNav />}
        {!home && !onSite && mainView === 'plan' && (
          <FloorTabs
            busy={busy}
            expanded={floorSettings}
            toggle={toggleFloorSettings}
            toolsHost={setToolsHost}
          />
        )}

        {broken && home !== 'files' && (
          <div className="set-aside" role="alert" data-testid="broken-project">
            {t('backup.broken', { name: broken.name || t('backup.unnamed') })}{' '}
            {broken.backup && (
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void restoreBackup(broken.backup!.key).catch((e: unknown) =>
                    setSaveError(
                      t(e instanceof DamagedBackup ? 'backup.damaged' : 'backup.restoreFailed'),
                    ),
                  )
                }
              >
                {t('backup.restoreLatest', {
                  date: new Date(broken.backup.savedAt).toLocaleString('cs-CZ'),
                })}
              </button>
            )}{' '}
            <button
              onClick={() => {
                setBackupsShown(true);
                setHome('files');
              }}
            >
              {t('backup.title')}
            </button>{' '}
            <button onClick={() => setBroken(null)}>{t('backup.dismiss')}</button>
          </div>
        )}
        {setAside && !broken && (
          <div className="set-aside" aria-live="polite" data-testid="set-aside">
            {t('autosave.setAside', {
              name: setAside.project.name,
              savedAt: new Date(setAside.savedAt).toLocaleString('cs-CZ'),
            })}{' '}
            <button className="primary" onClick={restoreSetAside}>
              {t('autosave.setAsideRestore')}
            </button>{' '}
            <button
              onClick={() => {
                void settleSetAside();
                setSetAside(null);
              }}
            >
              {t('autosave.setAsideDiscard')}
            </button>
          </div>
        )}
        {(saveError || backupFailed) && home !== 'files' && (
          <div role="alert" className="storage-warning">
            {saveError ?? t('backup.autoFailed')}
          </div>
        )}
        <footer>{t('app.legalNote')}</footer>
      </div>
    </FluentProvider>
  );
}

const renameProjectCmd = (name: string) => renameProject({ name });

function useSize(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // skryté plátno (záložka Topologie) si nechá poslední rozměr, editor zůstane připojený
    const update = () =>
      el.clientWidth > 0 && setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}
