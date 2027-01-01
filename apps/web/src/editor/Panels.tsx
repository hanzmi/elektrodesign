import { runFunction } from '../functions';
import { unitProfession, routeProfession, useModules } from '../professions';
import { UnitProperties } from './UnitProperties';
import {
  MEDIA_OF,
  PIPE_DISCIPLINES,
  type PipeMedium,
  type RouteDiscipline,
  UNIT_KINDS,
  type UnitKind,
} from '@ed/core';
import { SiteDiary } from './SiteDiary';
import { openModel3 } from '../navigate';
import { ConduitLayers } from './ConduitLayers';
import { Levels, RoomLevels } from './Levels';
import { WallDialog } from './WallDialog';
import { panelFeeder } from '@ed/electrical';
import { PortalHeight } from './PortalHeight';
import { RoomBudget } from './RoomBudgetButton';
import { RoomPdf } from './RoomPdf';
import { EquipmentPanel } from './EquipmentPanel';
import { ProtectionPanel } from './ProtectionPanel';
import { RoomAssistant } from './RoomAssistant';
import { RoomCopy } from './RoomCopyDialog';
import {
  type CableKind,
  type Id,
  type OpeningKind,
  type Point,
  type RoomType,
  type WallType,
  addFloor,
  removeFloor,
  updateFloor,
} from '@ed/core';
import {
  detectFloorRooms,
  distance,
  isSlidingKind,
  mmPerUnitFromReference,
  offsetForClearance,
  openingClearance,
  placementFromTwoPairs,
  resolveFloorRooms,
  roomFloors,
  setFloorPlacement,
  setPlanEntityFlags,
  setUnderlay,
  updateOpening,
  updateRoom,
  updateUnderlay,
  updateWall,
  wallRoomIds,
} from '@ed/geometry';
import { Button } from '@fluentui/react-components';
import { AddRegular, SettingsRegular, DismissRegular } from '@fluentui/react-icons';
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RemoveButton } from './RemoveButton';
import { type Tool, autoCtx, useProjectStore } from '../store';
import { DEFAULT_MM_PER_UNIT } from './Editor';

import { SlidingPanelsEditor } from './SlidingPanels';
import { AssemblyProperties, DeviceProperties, MultiDeviceProperties } from './DeviceProperties';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { RouteProperties } from './RouteProperties';
import { CableProperties } from './CableSection';
import { deviceCaption } from '../proposalText';
import { useCircuitLabels } from './circuit-labels';
import { useCatalog } from '../catalog';
import { worldToLocal } from './view';
import { Panel } from './Panel';
import {
  EmptySelection,
  type HeadProps,
  placeText,
  roomName,
  Section,
  SelectionCard,
} from './SelectionCard';
import { Action } from '../ui/controls';

/** Kreslicí nástroje; bez aktivního nástroje se vybírá (V nebo Esc, opětovný klik nástroj vypne). */
const TOOLS: Tool[] = [
  'equipment',
  'protect',
  'wall',
  'opening',
  'room',
  'device',
  'route',
  'riser',
  'service',
];

/**
 * Možnosti zapnutého kreslicího nástroje (v pravém panelu, nad vlastnostmi). Tlačítka nástrojů
 * jsou v ribbonu, přepínače zobrazení v jeho záložce Zobrazení.
 */
export function ToolOptions() {
  const disabledModules = useModules((s) => s.disabled);
  const { t } = useTranslation();
  const {
    tool,
    settings,
    updateSettings,
    floorId,
    dispatch,
    project,
    placementTool,
    wallDrawing,
    setTool,
  } = useProjectStore();
  if (!TOOLS.includes(tool)) return null;
  return (
    <Panel title={t('panel.toolOptions', { tool: t(`tool.${tool}`) })} testId="tool-options">
      <Action small kind="quiet" data-testid="tool-exit" onClick={() => setTool('select')}>
        {t('selection.exitTool')}
      </Action>
      {tool === 'equipment' && <EquipmentPanel />}
      {tool === 'protect' && <ProtectionPanel />}
      {TOOLS.includes(tool) && tool !== 'equipment' && tool !== 'protect' && tool !== 'wall' && (
        <p className="hint" data-testid="tool-pick-hint">
          {t(
            !placementTool && ['opening', 'room', 'device'].includes(tool)
              ? 'hint.pick.' + tool
              : 'hint.toolPick',
          )}
        </p>
      )}
      {tool === 'wall' && (
        <p className="hint" data-testid="wall-hint">
          {t(wallDrawing ? 'hint.wall' : 'hint.wallEdit')}
        </p>
      )}
      {tool === 'device' && <p className="hint">{t('hint.device')}</p>}
      {tool === 'route' && (
        <>
          <SelectField
            label={t('route.extend')}
            value={
              settings.routeTargetId && project.routes[settings.routeTargetId]
                ? settings.routeTargetId
                : ''
            }
            testId="route-tool-target"
            options={[
              ['', t('route.newRoute')],
              ...Object.values(project.routes)
                .filter((r) => !disabledModules.includes(routeProfession(r.discipline)))
                .filter((r) =>
                  Object.values(project.routeEdges).some(
                    (e) => e.routeId === r.id && e.laying !== 'riser',
                  ),
                )
                .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }))
                .map((r) => [r.id, r.label] as [string, string]),
            ]}
            onChange={(v) => updateSettings({ routeTargetId: (v || null) as Id | null })}
          />
          <OptionalNumberField
            label={t('route.height')}
            value={settings.routeZMm}
            testId="route-tool-height"
            onCommit={(v) => updateSettings({ routeZMm: v })}
          />
          <p className="hint">
            {t('route.heightHint')} {t('hint.route')}
          </p>
        </>
      )}
      {tool === 'service' && (
        <>
          <SelectField
            label={t('services.unit')}
            value={settings.unitKind}
            testId="unit-kind"
            options={UNIT_KINDS.filter((k) => !disabledModules.includes(unitProfession(k))).map(
              (k) => [k, t(`services.kind.${k}`)] as [string, string],
            )}
            onChange={(v) => updateSettings({ unitKind: v as UnitKind })}
          />
          <p className="hint">{t('services.toolHint')}</p>
        </>
      )}
      {tool === 'route' && <PipeOptions />}
      {tool === 'riser' && (
        <>
          <SelectField
            label={t('route.riserTo')}
            value={settings.riserFloorId ?? ''}
            options={[
              ['', '—'],
              ...project.floorOrder
                .filter((f) => f !== floorId)
                .map((f) => [f, project.floors[f]?.name ?? f] as [string, string]),
            ]}
            onChange={(v) => updateSettings({ riserFloorId: (v || null) as Id | null })}
          />
          <p className="hint">{t('hint.riser')}</p>
        </>
      )}
      {tool === 'room' && (
        <>
          {placementTool === 'room' && <p className="hint">{t('hint.room')}</p>}
          <button
            disabled={!floorId}
            onClick={() => floorId && dispatch(detectFloorRooms({ floorId }), autoCtx)}
          >
            {t('action.detectRooms')}
          </button>
        </>
      )}
    </Panel>
  );
}

/** Co nová trasa povede: kabely, nebo potrubí s médiem a průměry. */
function PipeOptions() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useProjectStore();
  const pipe = settings.routePipe;
  const disabledModules = useModules((s) => s.disabled);
  const options = PIPE_DISCIPLINES.filter(
    (d) => !disabledModules.includes(routeProfession(d)),
  ).flatMap((d): [string, string][] =>
    MEDIA_OF[d].length && d !== 'waste'
      ? MEDIA_OF[d].map((m) => [`${d}/${m}`, t(`services.medium.${m}`)])
      : [[d, t(`route.discipline.${d}`)]],
  );
  return (
    <>
      <SelectField
        label={t('services.carries')}
        value={pipe ? [pipe.discipline, pipe.medium].filter(Boolean).join('/') : ''}
        testId="route-tool-carries"
        options={
          disabledModules.includes('wiring') ? options : [['', t('services.cables')], ...options]
        }
        onChange={(v) => {
          const [discipline, medium] = v.split('/') as [RouteDiscipline, PipeMedium?];
          updateSettings({
            routeTargetId: null,
            routePipe: v
              ? {
                  ...pipe,
                  discipline,
                  medium: medium ?? null,
                  // materiál patří k účelu vodiče, na jiný se nepřenáší
                  material: null,
                  ...(discipline === 'earthing' && { boreMm: null }),
                }
              : null,
          });
        }}
      />
      {pipe && (
        <>
          <OptionalNumberField
            label={t('route.diameter')}
            value={pipe.diameterMm ?? null}
            testId="route-tool-diameter"
            onCommit={(diameterMm) => updateSettings({ routePipe: { ...pipe, diameterMm } })}
          />
          {pipe.discipline === 'earthing' ? (
            <TextField
              label={t('earthing.material')}
              value={pipe.material ?? ''}
              testId="route-tool-material"
              onCommit={(v) =>
                updateSettings({ routePipe: { ...pipe, material: v.trim() || null } })
              }
            />
          ) : (
            <OptionalNumberField
              label={t('services.bore')}
              value={pipe.boreMm ?? null}
              testId="route-tool-bore"
              onCommit={(boreMm) => updateSettings({ routePipe: { ...pipe, boreMm } })}
            />
          )}
        </>
      )}
    </>
  );
}

/**
 * Podlaží jako záložky pod plátnem (jako listy v Excelu): přepnutí klikem, „+“ přidá podlaží.
 * Nastavení podlaží (název, výška, podklad, zarovnání) otevřete u záložek podlaží.
 */
export function FloorTabs({
  expanded,
  toggle,
  toolsHost,
  busy,
}: {
  expanded: boolean;
  toggle: () => void;
  /** Místo pro měřítko a krok posunu, které kreslí editor. */
  toolsHost: (el: HTMLDivElement | null) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const { project, floorId, setFloor, dispatch, settings, updateSettings } = useProjectStore();
  return (
    <div className="floor-tabs" inert={busy}>
      <nav className="floor-nav" aria-label={t('floor.list')}>
        <ul className="floors" data-testid="floors">
          {project.floorOrder.map((id) => (
            <li key={id}>
              <button aria-pressed={id === floorId} onClick={() => setFloor(id)}>
                {project.floors[id]!.name}
              </button>
            </li>
          ))}
        </ul>
        <Button
          appearance="subtle"
          size="small"
          icon={<AddRegular />}
          aria-label={t('action.addFloor')}
          title={t('action.addFloor')}
          onClick={() =>
            dispatch(
              addFloor({
                name: t('floor.defaultName', { n: project.floorOrder.length + 1 }),
                clearHeightMm: 2600,
                elevationMm: project.floorOrder.length * 3000,
              }),
            )
          }
        />
        <Button
          data-testid="floor-settings-toggle"
          className="floor-settings-toggle"
          size="small"
          appearance="subtle"
          aria-expanded={expanded}
          aria-controls={expanded ? 'floor-options' : undefined}
          icon={<SettingsRegular />}
          onClick={toggle}
        >
          {t('floor.settings')}
        </Button>
      </nav>
      <div className="plan-tools">
        <div className="plan-tools-host" ref={toolsHost} />
        <div className="grid-step">
          <NumberField
            label={t('snap.grid')}
            value={settings.gridMm}
            onCommit={(v) => updateSettings({ gridMm: v })}
          />
        </div>
      </div>
    </div>
  );
}

export function FloorPanel(props: { close: () => void; picks: Point[]; clearPicks: () => void }) {
  const { t } = useTranslation();
  const { project, floorId, dispatch, assets, tool, setTool } = useProjectStore();
  const floor = floorId ? project.floors[floorId] : undefined;
  const [lengthMm, setLengthMm] = useState(1000);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    document.getElementById('floor-options')?.scrollIntoView({ block: 'nearest' });
  }, []);
  // zarovnání: 2 body na tomto podlaží + 2 cílové body
  useEffect(() => {
    if (tool !== 'align' || props.picks.length < 4 || !floorId) return;
    const [s1, s2, d1, d2] = props.picks as [Point, Point, Point, Point];
    const pl = placementFromTwoPairs(s1, s2, d1, d2);
    dispatch(setFloorPlacement({ floorId, offsetMm: pl.offsetMm, rotationDeg: pl.rotationDeg }));
    setMessage(
      Math.abs(pl.scaleRatio - 1) > 0.01
        ? t('align.scaleWarning', { pct: ((pl.scaleRatio - 1) * 100).toFixed(1) })
        : t('align.done'),
    );
    props.clearPicks();
    setTool('select');
  }, [props.picks, tool, floorId, dispatch, props, setTool, t]);

  const applyCalibration = () => {
    const u = floor?.underlay;
    if (!u || !floor || props.picks.length < 2) return;
    const mm = u.mmPerUnit ?? DEFAULT_MM_PER_UNIT;
    const [l1, l2] = props.picks.map((p) => worldToLocal(p, floor.placement)) as [Point, Point];
    const src = (p: Point) => ({ x: (p.x - u.offsetMm.x) / mm, y: (p.y - u.offsetMm.y) / mm });
    const newMm = mmPerUnitFromReference(src(l1), src(l2), lengthMm);
    const s1 = src(l1);
    dispatch(
      updateUnderlay({
        floorId: floor.id,
        mmPerUnit: newMm,
        offsetMm: { x: l1.x - s1.x * newMm, y: l1.y - s1.y * newMm },
      }),
    );
    setMessage(t('calibrate.done', { mm: newMm.toFixed(3) }));
    props.clearPicks();
    setTool('select');
  };

  return (
    <section className="panel floor-options" id="floor-options" data-testid="floor-settings">
      <h3>
        {t('floor.settings')}
        <Button
          size="small"
          appearance="subtle"
          icon={<DismissRegular />}
          aria-label={t('labelsImport.close')}
          onClick={props.close}
        />
      </h3>
      <div className="panel-body">
        {floor && (
          <>
            <TextField
              label={t('floor.name')}
              value={floor.name}
              onCommit={(v) => dispatch(updateFloor({ id: floor.id, name: v }))}
            />
            <NumberField
              label={t('floor.clearHeight')}
              value={floor.clearHeightMm}
              onCommit={(v) => dispatch(updateFloor({ id: floor.id, clearHeightMm: v }))}
            />
            <ConduitLayers key={floor.id} floor={floor} />
            {project.floorOrder.length > 1 && (
              <button onClick={() => dispatch(removeFloor({ id: floor.id }))}>
                {t('action.removeFloor')}
              </button>
            )}
            {/* podklad vzniká importem půdorysu; tady jen jeho zobrazení, kalibrace a odebrání */}
            {floor.underlay && (
              <>
                <h4>{t('underlay.title')}</h4>
                <p className="meta">
                  {floor.underlay.mmPerUnit
                    ? t(floor.underlay.kind === 'pdf' ? 'underlay.scalePdf' : 'underlay.scale', {
                        mm: floor.underlay.mmPerUnit.toFixed(3),
                      })
                    : t('underlay.uncalibrated')}
                  {!assets[floor.underlay.assetId] && ` · ${t('underlay.missing')}`}
                </p>
                <label>
                  {t('underlay.opacity')}
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={floor.underlay.opacity}
                    onChange={(e) =>
                      dispatch(
                        updateUnderlay({ floorId: floor.id, opacity: Number(e.target.value) }),
                      )
                    }
                  />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={floor.underlay.visible}
                    onChange={(e) =>
                      dispatch(updateUnderlay({ floorId: floor.id, visible: e.target.checked }))
                    }
                  />
                  {t('underlay.visible')}
                </label>
                <div className="row">
                  <button
                    aria-pressed={tool === 'calibrate'}
                    onClick={() => {
                      props.clearPicks();
                      setTool('calibrate');
                    }}
                  >
                    {t('tool.calibrate')}
                  </button>
                  <Action
                    kind="danger"
                    onClick={() => dispatch(setUnderlay({ floorId: floor.id, underlay: null }))}
                  >
                    {t('underlay.remove')}
                  </Action>
                </div>
              </>
            )}
            {tool === 'calibrate' && (
              <div className="callout">
                <p>{t('calibrate.hint', { n: props.picks.length })}</p>
                {props.picks.length >= 2 && (
                  <>
                    <p className="meta">
                      {t('calibrate.measured', {
                        mm: Math.round(distance(props.picks[0]!, props.picks[1]!)),
                      })}
                    </p>
                    <NumberField
                      label={t('calibrate.length')}
                      value={lengthMm}
                      onCommit={setLengthMm}
                      testId="calibrate-length"
                    />
                    <button onClick={applyCalibration}>{t('calibrate.apply')}</button>
                  </>
                )}
              </div>
            )}
            {project.floorOrder.length > 1 && (
              <>
                <h4>{t('align.title')}</h4>
                <button
                  aria-pressed={tool === 'align'}
                  onClick={() => {
                    props.clearPicks();
                    setTool('align');
                  }}
                >
                  {t('tool.align')}
                </button>
                {tool === 'align' && (
                  <p className="callout">{t('align.hint', { n: props.picks.length })}</p>
                )}
              </>
            )}
            {message && (
              <p role="status" className="info">
                {message}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const WALL_TYPES: WallType[] = ['exterior', 'loadBearing', 'partition', 'drywall'];
const OPENING_KINDS: OpeningKind[] = [
  'door',
  'frenchDoor',
  'pocketDoor',
  'window',
  'liftSlide',
  'tiltSlide',
  'gate',
  'passage',
];
const ROOM_TYPES: RoomType[] = [
  'room',
  'living-kitchen',
  'kitchen',
  'bedroom',
  'bathroom',
  'wc',
  'hall',
  'storage',
  'technical',
  'garage',
  'outdoor',
  'other',
];

function SelectedCable(props: { id: Id; kind: CableKind }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const what = deviceCaption(p, props.id, byCode, labels);
  return (
    <CableProperties
      deviceId={props.id}
      kind={props.kind}
      title={t(
        props.kind === 'bus'
          ? 'cable.selectedBus'
          : panelFeeder(p, props.id)
            ? 'cable.selectedFeeder'
            : 'cable.selected',
        { what },
      )}
    />
  );
}

export function PropertiesPanel() {
  const { t } = useTranslation();
  const { project, selection, dispatch, floorId, multi, tool } = useProjectStore();
  if (multi.length > 0) return <MultiDeviceProperties />;
  if (selection?.kind === 'zone') return null;
  if (selection?.kind === 'device') return <DeviceProperties id={selection.id} />;
  if (selection?.kind === 'assembly') return <AssemblyProperties id={selection.id} />;
  if (selection?.kind === 'cable')
    return <SelectedCable id={selection.id} kind={selection.cable} />;
  if (selection?.kind === 'unit') return <UnitProperties id={selection.id} />;
  if (selection?.kind === 'routeNode' || selection?.kind === 'routeEdge')
    return <RouteProperties kind={selection.kind} id={selection.id} />;
  if (!selection) return tool === 'select' ? <EmptySelection /> : null;
  const id = selection.id as Id;
  let body: ReactNode;
  let head: HeadProps = { title: t(`panel.selected.${selection.kind}`) };
  let advanced: ReactNode = null;
  let lock: {
    collection: 'walls' | 'openings' | 'rooms' | 'wallNodes';
    locked: boolean;
    origin: string;
  };

  if (selection.kind === 'wall') {
    const w = project.walls[id]!;
    lock = { collection: 'walls', locked: w.locked, origin: w.origin };
    head = {
      ...head,
      detail: (
        <p className="meta">
          {t(`wallType.${w.type}`)} · {w.thicknessMm} mm
        </p>
      ),
      place: project.floors[w.floorId]?.name ?? '',
      pending: w.review === 'pending',
      actions: (
        <>
          <WallDialog key={`blocks-${id}`} wall={w} />
          <Action data-testid="wall-model3" onClick={openModel3}>
            {t('model3.show')}
          </Action>
        </>
      ),
    };
    advanced = (
      <>
        {w.layers.length > 0 && (
          <p className="meta">
            {w.layers.map((l) => `${l.material} ${l.thicknessMm}`).join(' + ')} mm
          </p>
        )}
        {w.reason && <p className="meta">{w.reason}</p>}
      </>
    );
    body = (
      <>
        <Section id="params">
          <NumberField
            label={t('wall.thickness')}
            value={w.thicknessMm}
            onCommit={(v) => dispatch(updateWall({ id, thicknessMm: v, layers: [] }))}
          />
          <NumberField
            label={t('wall.height')}
            value={w.heightMm}
            onCommit={(v) => dispatch(updateWall({ id, heightMm: v }))}
          />
          <SelectField
            label={t('wall.type')}
            value={w.type}
            options={WALL_TYPES.map((v) => [v, t(`wallType.${v}`)])}
            onChange={(v) => dispatch(updateWall({ id, type: v as WallType }))}
          />
        </Section>
        <Levels floorId={w.floorId} roomIds={wallRoomIds(project, id)} />
        <Section id="results">
          <RoomBudget key={'budget' + id} entityId={id} />
          <SiteDiary key={'site' + id} place={{ wallId: id }} />
        </Section>
      </>
    );
  } else if (selection.kind === 'opening') {
    const o = project.openings[id]!;
    const host = project.walls[o.wallId]!;
    const levels = roomFloors(project, host.floorId);
    const adjacent = levels.adjacent(host, o.offsetMm);
    const local = levels.at(host, o.offsetMm, o.floorRoomId);
    const clearance = openingClearance(project, id);
    const setClearance = (side: 'before' | 'after', valueMm: number) => {
      if (!clearance) return;
      dispatch(
        updateOpening({
          id,
          offsetMm: offsetForClearance({ ...clearance, widthMm: o.widthMm, side, valueMm }),
        }),
      );
    };
    lock = { collection: 'openings', locked: o.locked, origin: o.origin };
    head = {
      ...head,
      detail: (
        <p className="meta">
          {[t(`openingKind.${o.kind}`), o.code, `${o.widthMm} × ${o.heightMm} mm`]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ),
      place: placeText(
        adjacent
          .map((r) => r.name)
          .filter(Boolean)
          .join(' / '),
        project.floors[host.floorId]?.name,
      ),
      pending: o.review === 'pending',
    };
    advanced = (
      <>
        {adjacent.length > 1 && (
          <label>
            Podlaha pro výšku otvoru
            <select
              value={adjacent.some((r) => r.id === o.floorRoomId) ? (o.floorRoomId ?? '') : ''}
              onChange={(e) =>
                dispatch(updateOpening({ id, floorRoomId: (e.target.value || null) as Id | null }))
              }
            >
              <option value="">Automaticky ({levels.at(host, o.offsetMm)} mm)</option>
              {adjacent.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.mm} mm
                </option>
              ))}
            </select>
          </label>
        )}
        <TextField
          label={t('opening.code')}
          value={o.code ?? ''}
          onCommit={(v) => dispatch(updateOpening({ id, code: v || null }))}
        />
        <TextField
          label={t('opening.blindCode')}
          value={o.blindCode ?? ''}
          onCommit={(v) => dispatch(updateOpening({ id, blindCode: v || null }))}
        />
      </>
    );
    body = (
      <>
        <Section id="params">
          <SelectField
            label={t('opening.kind')}
            value={o.kind}
            options={OPENING_KINDS.map((v) => [v, t(`openingKind.${v}`)])}
            onChange={(v) => dispatch(updateOpening({ id, kind: v as OpeningKind }))}
          />
          {o.kind === 'door' && (
            <>
              <button
                type="button"
                onClick={() =>
                  dispatch(
                    updateOpening({
                      id,
                      widthMm: 1050,
                      heightMm: 2300,
                      sillMm: 0,
                      doorSize: { widthMm: 900, heightMm: 2200 },
                    }),
                  )
                }
              >
                Dveře 900 × 2200 → otvor 1050 × 2300 mm
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={!!o.doorSize}
                  onChange={(e) =>
                    dispatch(
                      updateOpening({
                        id,
                        doorSize: e.target.checked
                          ? { widthMm: o.widthMm, heightMm: o.heightMm }
                          : null,
                      }),
                    )
                  }
                />{' '}
                Odlišné rozměry dveří
              </label>
              {o.doorSize && (
                <>
                  <NumberField
                    label="Šířka dveří (mm)"
                    value={o.doorSize.widthMm}
                    onCommit={(v) =>
                      dispatch(
                        updateOpening({
                          id,
                          doorSize: { widthMm: v, heightMm: o.doorSize!.heightMm },
                        }),
                      )
                    }
                  />
                  <NumberField
                    label="Výška dveří (mm)"
                    value={o.doorSize.heightMm}
                    onCommit={(v) =>
                      dispatch(
                        updateOpening({
                          id,
                          doorSize: { heightMm: v, widthMm: o.doorSize!.widthMm },
                        }),
                      )
                    }
                  />
                </>
              )}
              <strong>Stavební otvor</strong>
            </>
          )}
          <NumberField
            label={t('opening.width')}
            value={o.widthMm}
            onCommit={(v) => dispatch(updateOpening({ id, widthMm: v }))}
          />
          <NumberField
            label={t('opening.height')}
            value={o.heightMm}
            onCommit={(v) => dispatch(updateOpening({ id, heightMm: v }))}
          />
          <NumberField
            label={t('opening.sill')}
            value={o.sillMm}
            onCommit={(v) => dispatch(updateOpening({ id, sillMm: v }))}
          />
          {o.kind === 'window' && (
            <p className="meta">
              Parapet se měří od čisté podlahy. Od desky {o.sillMm + local} mm.
            </p>
          )}
          <PortalHeight opening={o} />
          {o.swing && !isSlidingKind(o.kind) && (
            <div className="row">
              <button
                onClick={() =>
                  dispatch(
                    updateOpening({
                      id,
                      swing: { ...o.swing!, hinge: o.swing!.hinge === 'start' ? 'end' : 'start' },
                    }),
                  )
                }
              >
                {t(o.kind === 'pocketDoor' ? 'opening.flipPocket' : 'opening.flipHinge')}
              </button>
              {o.kind !== 'pocketDoor' && (
                <button
                  onClick={() =>
                    dispatch(
                      updateOpening({
                        id,
                        swing: { ...o.swing!, side: o.swing!.side === 'left' ? 'right' : 'left' },
                      }),
                    )
                  }
                >
                  {t('opening.flipSide')}
                </button>
              )}
            </div>
          )}
          {o.panels && (
            <SlidingPanelsEditor
              widthMm={o.widthMm}
              panels={o.panels}
              onChange={(panels) => dispatch(updateOpening({ id, panels }))}
              onFlipSide={() =>
                dispatch(
                  updateOpening({
                    id,
                    swing: {
                      hinge: o.swing?.hinge ?? 'start',
                      side: (o.swing?.side ?? 'left') === 'left' ? 'right' : 'left',
                    },
                  }),
                )
              }
            />
          )}
        </Section>
        <Section id="place">
          <NumberField
            label={t('opening.offset')}
            value={o.offsetMm}
            onCommit={(v) => dispatch(updateOpening({ id, offsetMm: v }))}
          />
          {clearance && (
            <>
              <NumberField
                label={t('opening.clearanceBefore')}
                value={Math.round(clearance.beforeMm)}
                onCommit={(v) => setClearance('before', v)}
              />
              <NumberField
                label={t('opening.clearanceAfter')}
                value={Math.round(clearance.afterMm)}
                onCommit={(v) => setClearance('after', v)}
              />
            </>
          )}
        </Section>
        <Levels floorId={host.floorId} roomIds={adjacent.map((r) => r.id)} />
        <Section id="results">
          <RoomBudget key={'budget' + id} entityId={id} />
        </Section>
      </>
    );
  } else if (selection.kind === 'room') {
    const r = project.rooms[id]!;
    lock = { collection: 'rooms', locked: r.locked, origin: r.origin };
    const area = floorId
      ? resolveFloorRooms(project, floorId).rooms.find((x) => x.id === id)?.areaM2
      : null;
    const diff = area && r.areaTableM2 ? ((area - r.areaTableM2) / r.areaTableM2) * 100 : null;
    head = {
      ...head,
      kind: head.title,
      title: roomName(t, project, r),
      detail: (
        <p className="meta" data-testid="room-area">
          {area == null
            ? t('room.noArea')
            : t('room.area', {
                area: area.toLocaleString('cs-CZ', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                }),
              })}
          {diff !== null && ` · ${t('room.tableDiff', { pct: diff.toFixed(1) })}`}
        </p>
      ),
      place: placeText(t(`roomType.${r.type}`), project.floors[r.floorId]?.name),
      pending: r.review === 'pending',
      actions: (
        <>
          <RoomAssistant key={id + r.type} id={id} />
          <RoomCopy key={'copy' + id} id={id} />
        </>
      ),
    };
    advanced = (
      <>
        <p className="meta">{t(`room.boundary.${r.boundary.kind}`)}</p>
      </>
    );
    body = (
      <>
        <Section id="params">
          <TextField
            label={t('room.number')}
            value={r.number}
            onCommit={(v) => dispatch(updateRoom({ id, number: v }))}
          />
          <TextField
            label={t('room.name')}
            value={r.name}
            onCommit={(v) => dispatch(updateRoom({ id, name: v }))}
          />
          <SelectField
            label={t('room.type')}
            value={r.type}
            options={ROOM_TYPES.map((v) => [v, t(`roomType.${v}`)])}
            onChange={(v) => dispatch(updateRoom({ id, type: v as RoomType }))}
          />
          <NumberField
            label={t('room.clearHeight')}
            value={r.clearHeightMm}
            onCommit={(v) => dispatch(updateRoom({ id, clearHeightMm: v }))}
          />
        </Section>
        <RoomLevels id={id} />
        <Section id="results">
          <RoomBudget key={'budget' + id} id={id} />
          <SiteDiary key={'site' + id} place={{ roomId: id }} />
          <button onClick={() => runFunction('plan.finishes')} data-testid="room-finishes">
            {t('finish.open')}
          </button>
          <RoomPdf key={id} room={r} />
        </Section>
      </>
    );
  } else {
    const n = project.wallNodes[id]!;
    lock = { collection: 'wallNodes', locked: n.locked, origin: n.origin };
    head = {
      ...head,
      detail: (
        <p className="meta">
          x {Math.round(n.x)} mm, y {Math.round(n.y)} mm
        </p>
      ),
      place: project.floors[n.floorId]?.name ?? '',
    };
    body = null;
  }

  return (
    <SelectionCard of={selection} {...head} locked={lock.locked} origin={lock.origin}>
      {body}
      <Section id="advanced">
        {advanced}
        <label className="check">
          <input
            type="checkbox"
            checked={lock.locked}
            onChange={(e) =>
              dispatch(
                setPlanEntityFlags({ collection: lock.collection, id, locked: e.target.checked }),
              )
            }
          />
          {t('entity.locked')}
        </label>
      </Section>
      {selection.kind !== 'wallNode' && <RemoveButton of={{ kind: selection.kind, id }} />}
    </SelectionCard>
  );
}
