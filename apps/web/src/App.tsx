import { type Id, type Point, renameProject } from '@ed/core';
import {
  removeDevice,
  removeOpening,
  removeRoom,
  removeRouteEdge,
  removeRouteNode,
  removeWall,
  splitAssembly,
} from '@ed/geometry';
import { EdcError, loadEdc, saveEdc } from '@ed/io';
import { type ChangeEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { Editor } from './editor/Editor';
import { FloorPanel, PropertiesPanel, ToolPanel } from './editor/Panels';
import { ReviewPanel } from './editor/ReviewPanel';
import { KnxView } from './editor/KnxView';
import { CablesView } from './editor/CablesView';
import { ProposalPanel } from './editor/ProposalPanel';
import { Topology } from './editor/Topology';
import { downloadBytes, projectFileName } from './file';
import { newProject, useProjectStore } from './store';

const saveLater = debounce(writeAutosave, 400);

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
  const setProposalOpen = useProjectStore((s) => s.setProposalOpen);
  const setMainView = useProjectStore((s) => s.setMainView);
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
      if ((e.target as HTMLElement | null)?.closest('input, select, textarea')) return;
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
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'delete' || k === 'backspace') {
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
          if (selection.kind === 'wall') dispatch(removeWall({ id }));
          if (selection.kind === 'opening') dispatch(removeOpening({ id }));
          if (selection.kind === 'room') dispatch(removeRoom({ id }));
          if (selection.kind === 'routeNode') dispatch(removeRouteNode({ id }));
          if (selection.kind === 'routeEdge') dispatch(removeRouteEdge({ id }));
        });
        return;
      }
      const map: Record<string, typeof tool> = {
        v: 'select',
        w: 'wall',
        o: 'opening',
        r: 'room',
        p: 'device',
        t: 'route',
        s: 'riser',
        escape: 'select',
      };
      if (map[k] && !(k === 'escape' && (tool === 'wall' || tool === 'route'))) setTool(map[k]!);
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
    <div className="app">
      <header className="toolbar">
        <strong>{t('app.title')}</strong>
        <button onClick={() => replace(fresh())}>{t('action.new')}</button>
        <button onClick={() => fileInput.current?.click()}>{t('action.open')}</button>
        <input
          ref={fileInput}
          type="file"
          accept=".edc"
          hidden
          data-testid="open-input"
          onChange={(e) => void onOpen(e)}
        />
        <button
          onClick={() =>
            run(() =>
              downloadBytes(
                saveEdc(project, { assets: usedAssets() }),
                projectFileName(project.name),
              ),
            )
          }
        >
          {t('action.save')}
        </button>
        <input
          className="project-name"
          aria-label={t('project.name')}
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && commitName()}
        />
        <button
          data-testid="export-bom"
          onClick={() =>
            run(() => {
              const bytes = bomWorkbook(project, catalog, t);
              if (!bytes) setMessage({ kind: 'info', text: t('bom.empty') });
              else downloadBytes(bytes, `${t('bom.fileName')}.xlsx`, XLSX_MIME);
            })
          }
        >
          {t('action.exportBom')}
        </button>
        <span className="sep" />
        <button onClick={undo} disabled={!canUndo} aria-keyshortcuts="Control+Z">
          {t('action.undo')}
        </button>
        <button onClick={redo} disabled={!canRedo} aria-keyshortcuts="Control+Y">
          {t('action.redo')}
        </button>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <FloorPanel picks={picks} clearPicks={() => setPicks([])} />
          <ToolPanel />
          <CatalogPanel />
        </aside>
        <div className="main-area">
          <div className="view-tabs" role="tablist">
            {(['plan', 'topology', 'knx', 'cables'] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={mainView === v}
                className={mainView === v ? 'active' : ''}
                data-testid={`view-${v}`}
                onClick={() => setMainView(v)}
              >
                {t(`view.${v}`)}
              </button>
            ))}
            <button
              className={`propose${proposalOpen ? ' active' : ''}`}
              data-testid="proposal-open"
              onClick={() => setProposalOpen(!proposalOpen)}
            >
              {t('proposal.open')}
            </button>
          </div>
          {mainView === 'topology' && <Topology />}
          {mainView === 'knx' && <KnxView />}
          {mainView === 'cables' && <CablesView />}
          {proposalOpen && <ProposalPanel />}
          <div className="canvas" ref={canvasBox} hidden={mainView !== 'plan'}>
            {ready && size && (
              <Editor
                width={size.width}
                height={size.height}
                picks={picks}
                onPick={(p) => setPicks((ps) => [...ps, p])}
              />
            )}
          </div>
        </div>
        <aside className="sidebar right">
          <ReviewPanel />
          <PropertiesPanel />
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
  );
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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
