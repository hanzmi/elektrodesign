import { EquipmentCatalog } from './editor/EquipmentPanel';
import { type Id, type Point, renameProject } from '@ed/core';
import {
  removeDevice,
  removeEquipment,
  removeProtection,
  removeOpening,
  removeRoom,
  removeRouteEdge,
  removeRouteNode,
  removeWall,
  splitAssembly,
} from '@ed/geometry';
import { EdcError, loadEdc, saveEdc } from '@ed/io';
import { Button, FluentProvider, Tooltip, webLightTheme } from '@fluentui/react-components';
import { ArrowRedoRegular, ArrowUndoRegular, FlashRegular } from '@fluentui/react-icons';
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
import { useTranslation } from 'react-i18next';
import {
  type SetAsideProject,
  debounce,
  loadAutosave,
  loadCatalogLibrary,
  loadSetAside,
  settleSetAside,
  writeAutosave,
} from './autosave';
import { bomWorkbook } from './bom-export';
import { useCatalog } from './catalog';
import { CatalogPanel } from './editor/CatalogPanel';
import { ProjectGuide, Welcome } from './editor/ProjectGuide';
import { Editor } from './editor/Editor';
import { FloorPanel, FloorTabs, PropertiesPanel, ToolOptions } from './editor/Panels';
import { BugReport } from './BugReport';
import { Ribbon } from './Ribbon';
import { ToolCatalog, hasRibbonGallery, hasToolCatalog } from './editor/ToolCatalog';
import { ReviewPanel } from './editor/ReviewPanel';
import { ProposalPanel } from './editor/ProposalPanel';
import { CablesView, KnxView, PanelView, RackView, Topology } from './editor/SecondaryView';
import { FindingsPanel } from './editor/FindingsPanel';
import { HelpPanel } from './editor/HelpPanel';
import { XLSX_MIME, downloadBytes, projectFileName } from './file';
import { allPanelDocs, exportSheetsPdf } from './export/panel-docs';
import { allPanelDrawings, exportSchemaPdf } from './export/panel-drawing';
import { useRoutingOptions } from './editor/routing';
import { ignoresProjectShortcuts, isPlanShortcutTarget } from './shortcuts';
import { newProject, useProjectStore } from './store';

const saveLater = debounce(writeAutosave, 400);

const ImportDialog = lazy(() =>
  import('./import/ImportDialog').then((m) => ({ default: m.ImportDialog })),
);

export function App() {
  const { t } = useTranslation();
  const store = useProjectStore();
  const {
    project,
    canUndo,
    canRedo,
    dispatch,
    undo,
    redo,
    replace,
    assets,
    tool,
    setTool,
    selection,
  } = store;
  const [nameDraft, setNameDraft] = useState(project.name);
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [setAside, setSetAside] = useState<SetAsideProject | null>(null);
  const [picks, setPicks] = useState<Point[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const canvasBox = useRef<HTMLDivElement>(null);
  const size = useSize(canvasBox);
  const { catalog } = useCatalog();
  const setLibrary = useProjectStore((s) => s.setLibrary);
  const multi = useProjectStore((s) => s.multi);
  const mainView = useProjectStore((s) => s.mainView);
  const proposalOpen = useProjectStore((s) => s.proposalOpen);
  const importOpen = useProjectStore((s) => s.importOpen);
  const setImportOpen = useProjectStore((s) => s.setImportOpen);
  useEffect(() => {
    void loadCatalogLibrary().then(setLibrary);
  }, [setLibrary]);

  const fresh = useCallback(
    () => newProject(t('project.defaultName'), t('floor.defaultName', { n: 1 })),
    [t],
  );

  // start: obnova z automatického uložení, jinak nový projekt
  useEffect(() => {
    void loadAutosave().then((saved) => {
      if (saved) {
        replace(saved.project, saved.assets);
        setMessage({ kind: 'info', text: t('autosave.restored') });
      } else replace(fresh());
      setReady(true);
      void loadSetAside().then(setSetAside);
    });
  }, [replace, fresh, t]);

  useEffect(() => {
    if (ready) saveLater(project, assets);
  }, [project, assets, ready]);

  useEffect(() => setNameDraft(project.name), [project.name]);

  const restoreSetAside = () => {
    if (!setAside) return;
    const previous = { project, assets };
    replace(setAside.project, setAside.assets);
    void settleSetAside(previous);
    setSetAside(null);
    setMessage({ kind: 'info', text: t('autosave.setAsideRestored') });
  };
  useEffect(() => setPicks([]), [tool]);

  const routingOpts = useRoutingOptions();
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
      if (importOpen || proposalOpen || ignoresProjectShortcuts(e) || e.altKey) return;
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
      if (e.ctrlKey || e.metaKey || mainView !== 'plan') return;
      // mazání výběru i bez fokusu (např. po opuštění pole), písmenné zkratky jen z půdorysu
      const planTarget = isPlanShortcutTarget(e);
      if (k === 'delete' || k === 'backspace') {
        if (e.repeat || !(planTarget || e.target === document.body)) return;
        if (tool === 'equipment') {
          if (!store.equipmentIds.length) return;
          e.preventDefault();
          run(() =>
            store.batch(
              store.equipmentIds.map((id) => removeEquipment({ id })),
              'equipment.remove',
            ),
          );
          return;
        }
        if (multi.length === 0 && !selection) return;
        e.preventDefault();
        if (multi.length > 0) {
          run(() =>
            store.batch(
              multi.map((id) => removeDevice({ id })),
              'device.remove',
            ),
          );
          return;
        }
        if (!selection) return;
        const id = selection.id as Id;
        run(() => {
          if (selection.kind === 'device') dispatch(removeDevice({ id }));
          if (selection.kind === 'assembly') dispatch(splitAssembly({ id }));
          if (selection.kind === 'zone') dispatch(removeProtection({ id }));
          if (selection.kind === 'wall') dispatch(removeWall({ id }));
          if (selection.kind === 'opening') dispatch(removeOpening({ id }));
          if (selection.kind === 'room') dispatch(removeRoom({ id }));
          if (selection.kind === 'routeNode') dispatch(removeRouteNode({ id }));
          if (selection.kind === 'routeEdge') dispatch(removeRouteEdge({ id }));
        });
        return;
      }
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
        e.preventDefault();
        setTool(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const commitName = () => {
    if (nameDraft.trim() !== project.name) run(() => dispatch(renameProjectCmd(nameDraft)));
    else setNameDraft(project.name);
  };

  const onOpen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const loaded = loadEdc(new Uint8Array(await file.arrayBuffer()));
      replace(loaded.project, loaded.assets);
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

  // podklady, na které projekt odkazuje (ostatní se do souboru neukládají)
  const usedAssets = () =>
    Object.fromEntries(
      Object.values(project.floors)
        .map((f) => f.underlay?.assetId)
        .filter((a): a is string => !!a && !!assets[a])
        .map((a) => [a, assets[a]!]),
    );

  return (
    <FluentProvider theme={webLightTheme}>
      {/* třída rozvržení jen na vlastním obalu – FluentProvider ji předává i vrstvám tooltipů */}
      <div className="app">
        <a className="skip-workspace" href="#project-workspace">
          {t('app.skipWorkspace')}
        </a>
        <header className="titlebar">
          <span className="brand">
            <FlashRegular aria-hidden /> {t('app.title')}
          </span>
          <input
            className="project-name"
            aria-label={t('project.name')}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => e.key === 'Enter' && commitName()}
          />
          <span className="sep" />
          <BugReport />
          <Tooltip content={`${t('action.undo')} (Ctrl+Z)`} relationship="description">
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
          <Tooltip content={`${t('action.redo')} (Ctrl+Y)`} relationship="description">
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
        </header>
        <input
          ref={fileInput}
          type="file"
          accept=".edc"
          hidden
          data-testid="open-input"
          onChange={(e) => void onOpen(e)}
        />
        <Ribbon
          file={{
            onNew: () => replace(fresh()),
            onOpen: () => fileInput.current?.click(),
            onSave: () =>
              run(() =>
                downloadBytes(
                  saveEdc(project, { assets: usedAssets() }),
                  projectFileName(project.name),
                ),
              ),
            onBom: () =>
              run(() => {
                const bytes = bomWorkbook(project, catalog, t);
                if (!bytes) setMessage({ kind: 'info', text: t('bom.empty') });
                else downloadBytes(bytes, `${t('bom.fileName')}.xlsx`, XLSX_MIME);
              }),
            onSchemas: () => {
              setMessage(null);
              if (!Object.keys(project.panels).length) {
                setMessage({ kind: 'info', text: t('panelDrawing.noPanels') });
                return;
              }
              const name = t('panelDrawing.allFileName');
              void exportSchemaPdf(allPanelDrawings(project, routingOpts, t), name, name).catch(
                (e: Error) =>
                  setMessage({ kind: 'error', text: t('error.command', { message: e.message }) }),
              );
            },
            onPanelDocs: () => {
              setMessage(null);
              if (!Object.keys(project.panels).length) {
                setMessage({ kind: 'info', text: t('panelDrawing.noPanels') });
                return;
              }
              const name = t('panelDocs.fileName');
              void exportSheetsPdf(allPanelDocs(project, routingOpts, t), name, name).catch(
                (e: Error) =>
                  setMessage({ kind: 'error', text: t('error.command', { message: e.message }) }),
              );
            },
          }}
        />
        {importOpen && (
          <Suspense fallback={null}>
            <ImportDialog onClose={() => setImportOpen(false)} />
          </Suspense>
        )}

        <div className="workspace">
          {!hasRibbonGallery(tool) && mainView === 'plan' && (
            <aside className="sidebar" aria-label={t('app.toolsSidebar')}>
              {tool === 'equipment' ? (
                <EquipmentCatalog />
              ) : hasToolCatalog(tool) ? (
                <ToolCatalog />
              ) : (
                <CatalogPanel />
              )}
              <FloorPanel picks={picks} clearPicks={() => setPicks([])} />
            </aside>
          )}
          <main className="main-area" id="project-workspace" tabIndex={-1}>
            {mainView === 'topology' && <Topology />}
            {mainView === 'knx' && <KnxView />}
            {mainView === 'cables' && <CablesView />}
            {mainView === 'panel' && <PanelView />}
            {mainView === 'rack' && <RackView />}
            <FindingsPanel />
            <HelpPanel />

            <div className="canvas" ref={canvasBox} hidden={mainView !== 'plan'}>
              {ready && size && (
                <Editor
                  width={size.width}
                  height={size.height}
                  picks={picks}
                  onPick={(p) => setPicks((ps) => [...ps, p])}
                />
              )}
              {ready && mainView === 'plan' && !proposalOpen && (
                <Welcome onOpen={() => fileInput.current?.click()} />
              )}
            </div>
            {mainView === 'plan' && <FloorTabs />}
          </main>
          <aside
            className="sidebar right"
            aria-label={t('app.propertiesSidebar')}
            hidden={mainView === 'cables' && !message}
          >
            {proposalOpen && mainView === 'plan' ? (
              <ProposalPanel />
            ) : (
              <>
                {mainView === 'plan' && ready && <ProjectGuide />}
                <ReviewPanel />
                {mainView === 'plan' && <ToolOptions />}
                <PropertiesPanel />
              </>
            )}
            {message && (
              <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>
                {message.text}
              </p>
            )}
            <p className="meta">
              {t('project.schemaVersion', { version: project.schemaVersion })} ·{' '}
              {t('project.rulesProfile', { profile: project.rulesProfile })}
            </p>
          </aside>
        </div>

        {setAside && (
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
