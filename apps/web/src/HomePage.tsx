import { type Id, type Project, isCompany, updateCostSettings } from '@ed/core';
import { type ReactNode, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { MODULES, setDisabled, useModules } from './professions';
import { useTranslation } from 'react-i18next';
import { useCatalog } from './catalog';
import { downloadBom } from './bom-export';
import { CableExport } from './editor/CableExport';
import { HandoverButton } from './editor/HandoverButton';
import { IfcExport } from './editor/IfcExport';
import { KnxExports } from './editor/KnxExports';
import { PanelCircuitExports, PanelFrontExports, PanelSchemaExports } from './editor/PanelDiagram';
import { SiteDiary } from './editor/SiteDiary';
import { bomFor, roomLabels } from './bomView';
import { budgetView, downloadBudget } from './budgetView';
import { useEnabled } from './professions';
import { filterBudget, openArea, useNavStore } from './navigate';
import { RackDocs } from './editor/RackCheck';
import { useCableTable, useRoutingOptions } from './editor/routing';
import { allPanelDocs, exportSheetsPdf } from './export/panel-docs';
import { allPanelDrawings, exportSchemaPdf } from './export/panel-drawing';
import { useLayoutStore } from './layout';
import { SharePeople } from './SharePeople';
import { useCanSee } from './access';
import { setOnSite } from './onSite';
import { type HomeView, useProjectStore } from './store';
import { Action, Notice, Switcher } from './ui/controls';

const FloorDrawingDialog = lazy(() =>
  import('./export/FloorDrawingDialog').then((m) => ({ default: m.FloorDrawingDialog })),
);
const DxfDevicesDialog = lazy(() =>
  import('./import/DxfDevicesDialog').then((m) => ({ default: m.DxfDevicesDialog })),
);
const LabelsImportDialog = lazy(() =>
  import('./import/LabelsImportDialog').then((m) => ({ default: m.LabelsImportDialog })),
);
const PanelImportDialog = lazy(() =>
  import('./import/PanelImportDialog').then((m) => ({ default: m.PanelImportDialog })),
);
const IfcDialog = lazy(() => import('./editor/IfcDialog').then((m) => ({ default: m.IfcDialog })));

/** Jeden vstup nebo výstup projektu: co to je, tlačítka a proč zrovna nejde. */
function Item(props: { id: string; reason?: string | null | undefined; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <li data-testid={`home-item-${props.id}`}>
      <div>
        <strong>{t(`home.item.${props.id}.title`)}</strong>
        <span>{t(`home.item.${props.id}.text`)}</span>
        {props.reason && <em>{props.reason}</em>}
      </div>
      <div className="home-actions">{props.children}</div>
    </li>
  );
}

/** Domů: stavby a zálohy, importy, exporty a nastavení na jednom místě (#137). */
export function HomePage(props: {
  view: HomeView;
  /** Moje stavby a zálohy. */
  files: ReactNode;
  onSave: () => void;
  onOpenFile: () => void;
  onBackups: () => void;
  /** Hlášení, které jinak ukazuje pravý panel výkresu. */
  message: ReactNode;
  onCatalog: () => void;
  onDone: () => void;
  simple: boolean;
  onMode: (simple: boolean) => void;
  onMcp: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="home-page" data-testid="home-page" aria-label={t(`home.${props.view}`)}>
      {props.message}
      {props.view === 'files' && (
        <>
          <ul className="home-list home-places">
            <Item id="local">{null}</Item>
            <Item id="backup">
              <Action onClick={props.onBackups}>{t('backup.title')}</Action>
            </Item>
            <Item id="share">
              <SharePeople />
            </Item>
            <Item id="disk">
              <Action onClick={props.onSave}>{t('action.save')}</Action>
              <Action onClick={props.onOpenFile}>{t('action.open')}</Action>
            </Item>
          </ul>
          {props.files}
        </>
      )}
      {props.view === 'import' && <Imports onCatalog={props.onCatalog} onDone={props.onDone} />}
      {props.view === 'export' && <Exports onSave={props.onSave} />}
      {props.view === 'settings' && (
        <ul className="home-list">
          <Item id="mode">
            <Switcher
              label={t('home.item.mode.title')}
              value={props.simple ? 'basic' : 'full'}
              options={(['basic', 'full'] as const).map((v) => [v, t(`setup.${v}`)] as const)}
              onChange={(v) => props.onMode(v === 'basic')}
            />
          </Item>
          <Item id="onsite">
            <Action data-testid="home-onsite" onClick={() => setOnSite(true)}>
              {t('onsite.start')}
            </Action>
          </Item>
          <ModuleSettings />
          <BuilderSetting />
          <Item id="layout">
            <Action onClick={useLayoutStore.getState().reset}>{t('layout.reset')}</Action>
          </Item>
          <Item id="mcp">
            <McpStatus />
            <Action data-testid="home-mcp" onClick={props.onMcp}>
              {t('home.manage')}
            </Action>
          </Item>
        </ul>
      )}
    </section>
  );
}

function ModuleSettings() {
  const { t } = useTranslation();
  const { disabled, saved } = useModules();
  return (
    <li className="module-settings" data-testid="module-settings">
      <div>
        <strong>{t('modules.title')}</strong>
        <span>{t('modules.hint')}</span>
      </div>
      <div className="module-grid" role="group" aria-label={t('modules.title')}>
        {MODULES.map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={!disabled.includes(id)}
              data-testid={`module-${id}`}
              onChange={(e) =>
                setDisabled(e.target.checked ? disabled.filter((x) => x !== id) : [...disabled, id])
              }
            />
            <strong>{t(`area.${id}`)}</strong>
            <span>{t(`professionHint.${id}`)}</span>
          </label>
        ))}
      </div>
      <Action small disabled={!disabled.length} onClick={() => setDisabled([])}>
        {t('modules.reset')}
      </Action>
      {!saved && <em role="status">{t('modules.storage')}</em>}
    </li>
  );
}

/** Kdo staví: podle toho Rozpočet a Výdaje počítají s DPH nebo bez něj. Platí pro otevřenou stavbu. */
function BuilderSetting() {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const current = isCompany(project) ? 'company' : 'selfBuild';
  return (
    <Item id="builder">
      <Switcher
        label={t('home.item.builder.title')}
        value={current}
        testId="builder-"
        options={(['selfBuild', 'company'] as const).map(
          (mode) => [mode, t(`budget.mode_${mode}`)] as const,
        )}
        onChange={(mode) => {
          if (mode === current) return;
          const priced =
            Object.keys(project.materialPricesCzk ?? {}).length > 0 ||
            project.catalogItems.length > 0;
          if (!priced || window.confirm(t(`budget.modeConfirm.${mode}`)))
            dispatch(updateCostSettings({ mode }));
        }}
      />
    </Item>
  );
}

function McpStatus() {
  const { t } = useTranslation();
  const status = useProjectStore((s) => s.mcpStatus);
  return (
    <span className="mcp-status" data-state={status} data-testid="mcp-status">
      {t(`home.mcp.${status}`)}
    </span>
  );
}

function Imports(props: { onCatalog: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<'labels' | 'devices' | 'panel' | 'ifc' | null>(null);
  const setImportOpen = useProjectStore((s) => s.setImportOpen);
  const setMainView = useProjectStore((s) => s.setMainView);
  const floorId = useProjectStore((s) => s.floorId);
  const panelId = useDefaultPanel();
  /** Projekt před importem; převzatý import ho změní. */
  const [before, setBefore] = useState<Project | null>(null);
  const importOpen = useProjectStore((s) => s.importOpen);
  const { onDone } = props;
  const start = (what: 'plan' | 'labels' | 'devices' | 'panel') => {
    setBefore(useProjectStore.getState().project);
    if (what === 'plan') setImportOpen(true);
    else setOpen(what);
  };
  /** Převzatý import ukáže, po zrušení zůstane v Domů. */
  const finish = useCallback(
    (panel = false) => {
      if (!before || useProjectStore.getState().project === before) return;
      if (panel) setMainView('panel');
      onDone();
    },
    [before, setMainView, onDone],
  );
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !importOpen) finish();
    wasOpen.current = importOpen;
  }, [importOpen, finish]);
  const close = () => {
    setOpen(null);
    finish(open === 'panel');
  };
  const noFloor = floorId ? undefined : t('home.need.floor');
  const noPanel = panelId ? undefined : t('home.need.panel');
  return (
    <>
      <ul className="home-list">
        <Item id="planImport" reason={noFloor}>
          <Action data-testid="import-open" reason={noFloor} onClick={() => start('plan')}>
            {t('home.choose')}
          </Action>
        </Item>
        <Item id="dxfDevices" reason={noFloor}>
          <Action data-testid="dxf-devices-open" reason={noFloor} onClick={() => start('devices')}>
            {t('home.choose')}
          </Action>
        </Item>
        <Item id="labelsImport" reason={noFloor}>
          <Action data-testid="labels-import-open" reason={noFloor} onClick={() => start('labels')}>
            {t('home.choose')}
          </Action>
        </Item>
        <Item id="panelImport" reason={noPanel}>
          <Action data-testid="home-panel-import" reason={noPanel} onClick={() => start('panel')}>
            {t('home.choose')}
          </Action>
        </Item>
        <Item id="catalogImport">
          <Action data-testid="import-catalog" onClick={props.onCatalog}>
            {t('home.choose')}
          </Action>
        </Item>
        <Item id="ifcImport">
          <Action data-testid="open-ifc" onClick={() => setOpen('ifc')}>
            {t('home.choose')}
          </Action>
        </Item>
        <Item id="etsImport">
          <Action
            data-testid="ets-import"
            onClick={() => {
              setMainView('knx');
              props.onDone();
            }}
          >
            {t('home.goKnx')}
          </Action>
        </Item>
      </ul>
      <Suspense fallback={null}>
        {open === 'labels' && <LabelsImportDialog onClose={close} />}
        {open === 'devices' && <DxfDevicesDialog onClose={close} />}
        {open === 'panel' && panelId && <PanelImportDialog panelId={panelId} onClose={close} />}
        {open === 'ifc' && <IfcDialog onClose={() => setOpen(null)} />}
      </Suspense>
    </>
  );
}

const useSortedPanels = () => {
  const panels = useProjectStore((s) => s.project.panels);
  return Object.values(panels).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
};
/** Rozvaděč, se kterým se naposledy pracovalo. */
function useDefaultPanel(): Id | null {
  const panels = useSortedPanels();
  const last = useProjectStore((s) => s.panelViewId);
  return panels.find((p) => p.id === last)?.id ?? panels[0]?.id ?? null;
}

function Exports({ onSave }: { onSave: () => void }) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const floorId = useProjectStore((s) => s.floorId);
  const scope = useProjectStore((s) => s.exportPanel);
  const setScope = useProjectStore((s) => s.setExportPanel);
  const [floor, setFloor] = useState<Id | null>(floorId);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const { catalog } = useCatalog();
  const routing = useRoutingOptions();
  const panels = useSortedPanels();
  const one = panels.find((p) => p.id === scope);
  const table = useCableTable();
  const cables = table.rows.length;
  const assets = useProjectStore((s) => s.assets);
  const seesMoney = useCanSee('money');
  const siteOn = useEnabled('site') && seesMoney;
  const wanted = useNavStore((s) => s.budget.scope);
  const rooms = roomLabels(project, t);
  // smazaná místnost se vrátí na celou stavbu
  const known = wanted === 'none' || rooms.has(wanted as Id) ? wanted : 'all';
  const budget = {
    ...budgetView(project, bomFor(project, catalog, table), { tab: 'summary', scope: known }, t),
    scope: known,
  };
  const addresses = Object.keys(project.groupAddresses).length;
  const noPanel = panels.length ? undefined : t('home.need.panel');
  const run = (make: () => Promise<void> | void) => {
    setNote(null);
    setBusy(true);
    Promise.resolve()
      .then(make)
      .catch((e: Error) =>
        setNote({ kind: 'error', text: t('error.command', { message: e.message }) }),
      )
      .finally(() => setBusy(false));
  };
  const named = (name: string) => (one ? `${name} ${one.label}` : name);
  return (
    <>
      {note && <Notice kind={note.kind}>{note.text}</Notice>}
      <ul className="home-list">
        <Item id="edc">
          <Action data-testid="export-edc" onClick={onSave}>
            {t('home.download', { format: '.edc' })}
          </Action>
        </Item>
        <Item id="bom">
          <Action
            data-testid="export-bom"
            busy={busy}
            onClick={() =>
              run(() => {
                if (!downloadBom(project, catalog, t))
                  setNote({ kind: 'info', text: t('bom.empty') });
              })
            }
          >
            {t('home.download', { format: 'XLSX' })}
          </Action>
        </Item>
        <Item id="dossier" reason={project.floorOrder.length ? null : t('home.need.floor')}>
          <Action
            data-testid="export-dossier"
            reason={project.floorOrder.length ? undefined : t('home.need.floor')}
            busy={busy}
            onClick={() =>
              run(async () => {
                const { buildingDossier } = await import('./export/dossier');
                const name = t('mcp.document.complete', { name: project.name });
                const preferred = { scale: 50, format: 'A3' } as const;
                await exportSheetsPdf(
                  buildingDossier(project, routing, catalog, preferred, t),
                  name,
                  name,
                );
              })
            }
          >
            {t('home.download', { format: 'PDF' })}
          </Action>
        </Item>
        <Item id="floor" reason={floorId ? null : t('home.need.floor')}>
          <select
            aria-label={t('home.floorScope')}
            value={floor ?? ''}
            onChange={(e) => setFloor(e.target.value as Id)}
          >
            {project.floorOrder.map((id) => (
              <option key={id} value={id}>
                {project.floors[id]!.name}
              </option>
            ))}
          </select>
          <Action
            data-testid="export-floors"
            reason={floorId ? undefined : t('home.need.floor')}
            onClick={() => setDrawing(true)}
          >
            {t('home.preview')}
          </Action>
        </Item>
        <Item id="panel" reason={noPanel}>
          <select
            aria-label={t('home.panelScope')}
            data-testid="export-panel-scope"
            disabled={!panels.length}
            value={one?.id ?? ''}
            onChange={(e) => setScope((e.target.value || null) as Id | null)}
          >
            <option value="">{t('home.allPanels')}</option>
            {panels.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label || '?'}
              </option>
            ))}
          </select>
          <Action
            data-testid="export-schemas"
            reason={noPanel}
            busy={busy}
            onClick={() =>
              run(() => {
                const name = named(t('panelDrawing.allFileName'));
                return exportSchemaPdf(allPanelDrawings(project, routing, t, one?.id), name, name);
              })
            }
          >
            {t('home.schemaPdf')}
          </Action>
          <Action
            data-testid="export-panel-docs"
            reason={noPanel}
            busy={busy}
            onClick={() =>
              run(() => {
                const name = named(t('panelDocs.fileName'));
                return exportSheetsPdf(allPanelDocs(project, routing, t, one?.id), name, name);
              })
            }
          >
            {t('home.docsPdf')}
          </Action>
          {one && (
            <div className="home-parts" data-testid="export-panel-parts">
              <div>
                <span>{t('home.part.schema')}</span>
                <PanelSchemaExports panelId={one.id} />
              </div>
              <div>
                <span>{t('home.part.circuits')}</span>
                <PanelCircuitExports panelId={one.id} />
              </div>
              <div>
                <span>{t('home.part.front')}</span>
                <PanelFrontExports panelId={one.id} />
              </div>
            </div>
          )}
        </Item>
        <Item id="cables" reason={cables ? null : t('cables.none')}>
          <CableExport />
        </Item>
        <Item id="knx" reason={addresses ? null : t('knx.gaEmpty')}>
          <KnxExports />
        </Item>
        <Item id="rack">
          <RackDocs empty={t('home.need.rack')} />
        </Item>
        <Item id="ifc" reason={project.floorOrder.length ? null : t('home.need.floor')}>
          <IfcExport />
          <HandoverButton />
        </Item>
        <Item id="budget">
          <select
            aria-label={t('budget.scope')}
            data-testid="export-budget-scope"
            value={budget.scope}
            onChange={(e) => filterBudget({ scope: e.target.value })}
          >
            <option value="all">{t('budget.all')}</option>
            {[...rooms].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="none">{t('budget.none')}</option>
          </select>
          <Action
            data-testid="export-budget"
            reason={budget.rows.length ? undefined : t('budget.empty')}
            busy={busy}
            onClick={() =>
              run(() => {
                downloadBudget(project, budget, t);
              })
            }
          >
            {t('home.download', { format: 'XLSX' })}
          </Action>
          {siteOn && (
            <Action
              onClick={() => openArea({ kind: 'budget', tab: 'summary', scope: budget.scope })}
            >
              {t('home.budgetOpen')}
            </Action>
          )}
        </Item>
        <Item id="site">
          <Action
            data-testid="export-diary"
            busy={busy}
            onClick={() =>
              run(() => import('./export/diary-pdf').then((m) => m.diaryPdf(project, assets, t)))
            }
          >
            {t('diary.pdf')}
          </Action>
          <SiteDiary label={t('home.goSite')} />
        </Item>
        <Item id="walls">{null}</Item>
      </ul>
      {drawing && floor && (
        <Suspense fallback={null}>
          <FloorDrawingDialog floorId={floor} onClose={() => setDrawing(false)} />
        </Suspense>
      )}
    </>
  );
}
