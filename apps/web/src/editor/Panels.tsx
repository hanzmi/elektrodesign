import {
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
  removeOpening,
  removeRoom,
  removeWall,
  resolveFloorRooms,
  setFloorPlacement,
  setPlanEntityFlags,
  setUnderlay,
  updateOpening,
  updateRoom,
  updateUnderlay,
  updateWall,
} from '@ed/geometry';
import { type ReactNode, Suspense, lazy, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Tool, autoCtx, useProjectStore } from '../store';
import { isPdf, loadPdfTools } from '../import/pdf-lazy';
import { DEFAULT_MM_PER_UNIT } from './Editor';

const ImportDialog = lazy(() =>
  import('../import/ImportDialog').then((m) => ({ default: m.ImportDialog })),
);
import { SlidingPanelsEditor } from './SlidingPanels';
import { worldToLocal } from './view';

const TOOLS: { tool: Tool; key: string }[] = [
  { tool: 'select', key: 'V' },
  { tool: 'wall', key: 'W' },
  { tool: 'opening', key: 'O' },
  { tool: 'room', key: 'R' },
];

export function ToolPanel() {
  const { t } = useTranslation();
  const { tool, setTool, settings, updateSettings, floorId, dispatch } = useProjectStore();
  return (
    <section className="panel">
      <h3>{t('panel.tools')}</h3>
      <div className="tools" role="toolbar">
        {TOOLS.map(({ tool: id, key }) => (
          <button
            key={id}
            aria-pressed={tool === id}
            onClick={() => setTool(id)}
            aria-keyshortcuts={key}
          >
            {t(`tool.${id}`)}
          </button>
        ))}
      </div>
      {tool === 'wall' && (
        <>
          <NumberField
            label={t('wall.thickness')}
            value={settings.wallThicknessMm}
            onCommit={(v) => updateSettings({ wallThicknessMm: v })}
          />
          <SelectField
            label={t('wall.type')}
            value={settings.wallType}
            options={WALL_TYPES.map((v) => [v, t(`wallType.${v}`)])}
            onChange={(v) => updateSettings({ wallType: v as WallType })}
          />
          <p className="hint">{t('hint.wall')}</p>
        </>
      )}
      {tool === 'opening' && (
        <SelectField
          label={t('opening.kind')}
          value={settings.openingKind}
          options={OPENING_KINDS.map((v) => [v, t(`openingKind.${v}`)])}
          onChange={(v) => updateSettings({ openingKind: v as OpeningKind })}
        />
      )}
      {tool === 'room' && (
        <>
          <p className="hint">{t('hint.room')}</p>
          <button
            disabled={!floorId}
            onClick={() => floorId && dispatch(detectFloorRooms({ floorId }), autoCtx)}
          >
            {t('action.detectRooms')}
          </button>
        </>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={settings.snapping}
          onChange={(e) => updateSettings({ snapping: e.target.checked })}
        />
        {t('snap.enabled')}
      </label>
      <NumberField
        label={t('snap.grid')}
        value={settings.gridMm}
        onCommit={(v) => updateSettings({ gridMm: v })}
      />
    </section>
  );
}

export function FloorPanel(props: { picks: Point[]; clearPicks: () => void }) {
  const { t } = useTranslation();
  const { project, floorId, setFloor, dispatch, addAsset, assets, tool, setTool } =
    useProjectStore();
  const floor = floorId ? project.floors[floorId] : undefined;
  const [lengthMm, setLengthMm] = useState(1000);
  const [message, setMessage] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const onUnderlay = async (file: File | undefined) => {
    if (!file || !floorId) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const assetId = `underlay-${floorId}-${file.name}`;
    const pdf = isPdf(bytes);
    // u PDF se měřítko zkusí najít v razítku; jinak kalibrace dvěma body
    let mmPerUnit: number | null = null;
    if (pdf) {
      try {
        const { detectScale, extractPdfPage } = await loadPdfTools();
        const scale = detectScale((await extractPdfPage(bytes)).texts);
        if (scale) {
          mmPerUnit = scale.mmPerPt;
          setMessage(t('underlay.pdfScale', { ratio: scale.denominator }));
        }
      } catch {
        setMessage(t('import.error.read'));
        return;
      }
    }
    addAsset(assetId, bytes);
    dispatch(
      setUnderlay({
        floorId,
        underlay: {
          assetId,
          kind: pdf ? 'pdf' : 'image',
          page: 1,
          crop: null,
          mmPerUnit,
          rotationDeg: 0,
          offsetMm: { x: 0, y: 0 },
          opacity: 0.6,
          locked: true,
          visible: true,
        },
      }),
    );
    if (!mmPerUnit) setTool('calibrate');
  };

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
    <section className="panel">
      <h3>{t('floor.list')}</h3>
      <ul className="floors" data-testid="floors">
        {project.floorOrder.map((id) => (
          <li key={id}>
            <button aria-pressed={id === floorId} onClick={() => setFloor(id)}>
              {project.floors[id]!.name}
            </button>
          </li>
        ))}
      </ul>
      <div className="row">
        <button
          onClick={() =>
            dispatch(
              addFloor({
                name: t('floor.defaultName', { n: project.floorOrder.length + 1 }),
                clearHeightMm: 2600,
                elevationMm: project.floorOrder.length * 3000,
              }),
            )
          }
        >
          {t('action.addFloor')}
        </button>
        {floor && project.floorOrder.length > 1 && (
          <button onClick={() => dispatch(removeFloor({ id: floor.id }))}>
            {t('action.removeFloor')}
          </button>
        )}
      </div>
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
          <h4>{t('import.section')}</h4>
          <button data-testid="import-open" onClick={() => setImportOpen(true)}>
            {t('import.open')}
          </button>
          {importOpen && (
            <Suspense fallback={<p className="meta">{t('import.reading')}</p>}>
              <ImportDialog onClose={() => setImportOpen(false)} />
            </Suspense>
          )}
          <h4>{t('underlay.title')}</h4>
          <label className="file">
            {t('underlay.load')}
            <input
              type="file"
              accept="image/png,image/jpeg,application/pdf"
              data-testid="underlay-input"
              onChange={(e) => void onUnderlay(e.target.files?.[0])}
            />
          </label>
          {floor.underlay && (
            <>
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
                    dispatch(updateUnderlay({ floorId: floor.id, opacity: Number(e.target.value) }))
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
                <button
                  onClick={() => dispatch(setUnderlay({ floorId: floor.id, underlay: null }))}
                >
                  {t('underlay.remove')}
                </button>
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

export function PropertiesPanel() {
  const { t } = useTranslation();
  const { project, selection, dispatch, floorId } = useProjectStore();
  if (!selection) {
    return (
      <section className="panel">
        <h3>{t('panel.properties')}</h3>
        <p className="hint">{t('hint.select')}</p>
      </section>
    );
  }
  const id = selection.id as Id;
  const remove = () => {
    if (selection.kind === 'wall') dispatch(removeWall({ id }));
    if (selection.kind === 'opening') dispatch(removeOpening({ id }));
    if (selection.kind === 'room') dispatch(removeRoom({ id }));
  };
  let body: ReactNode;
  let lock: {
    collection: 'walls' | 'openings' | 'rooms' | 'wallNodes';
    locked: boolean;
    origin: string;
  };

  if (selection.kind === 'wall') {
    const w = project.walls[id]!;
    lock = { collection: 'walls', locked: w.locked, origin: w.origin };
    body = (
      <>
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
        {w.layers.length > 0 && (
          <p className="meta">
            {w.layers.map((l) => `${l.material} ${l.thicknessMm}`).join(' + ')} mm
          </p>
        )}
        {w.reason && <p className="meta">{w.reason}</p>}
      </>
    );
  } else if (selection.kind === 'opening') {
    const o = project.openings[id]!;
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
    body = (
      <>
        <SelectField
          label={t('opening.kind')}
          value={o.kind}
          options={OPENING_KINDS.map((v) => [v, t(`openingKind.${v}`)])}
          onChange={(v) => dispatch(updateOpening({ id, kind: v as OpeningKind }))}
        />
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
      </>
    );
  } else if (selection.kind === 'room') {
    const r = project.rooms[id]!;
    lock = { collection: 'rooms', locked: r.locked, origin: r.origin };
    const area = floorId
      ? resolveFloorRooms(project, floorId).rooms.find((x) => x.id === id)?.areaM2
      : null;
    const diff = area && r.areaTableM2 ? ((area - r.areaTableM2) / r.areaTableM2) * 100 : null;
    body = (
      <>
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
        <p className="meta">{t(`room.boundary.${r.boundary.kind}`)}</p>
      </>
    );
  } else {
    const n = project.wallNodes[id]!;
    lock = { collection: 'wallNodes', locked: n.locked, origin: n.origin };
    body = (
      <p className="meta">
        x {Math.round(n.x)} mm, y {Math.round(n.y)} mm
      </p>
    );
  }

  return (
    <section className="panel" data-testid="properties">
      <h3>{t(`panel.selected.${selection.kind}`)}</h3>
      {body}
      {
        <>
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
          <p className="meta">{t(`entity.origin.${lock.origin}`)}</p>
        </>
      }
      {selection.kind !== 'wallNode' && <button onClick={remove}>{t('action.delete')}</button>}
    </section>
  );
}

function NumberField(props: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  testId?: string;
}) {
  const [v, setV] = useState(String(props.value));
  useEffect(() => setV(String(props.value)), [props.value]);
  const commit = () => {
    const n = Number(v.replace(',', '.'));
    if (Number.isFinite(n) && n !== props.value) props.onCommit(n);
    // odmítnutou hodnotu vrátíme; přijatou přepíše efekt podle nové hodnoty modelu
    setV(String(props.value));
  };
  return (
    <label>
      {props.label}
      <input
        inputMode="decimal"
        value={v}
        data-testid={props.testId}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

function TextField(props: { label: string; value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(props.value);
  useEffect(() => setV(props.value), [props.value]);
  const commit = () => v !== props.value && props.onCommit(v);
  return (
    <label>
      {props.label}
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

function SelectField(props: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <label>
      {props.label}
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
