import {
  type Id,
  PIPE_USES,
  type PipeUse,
  type Point,
  saveFoundationStrip,
  saveMeshLayer,
} from '@ed/core';
import {
  blockLayout,
  foundationBlocks,
  foundationMeshes,
  foundationPlan,
  placedBuildingModel,
  foundationProbe,
  foundationRebar,
  foundationTakeoff,
  foundationTrace,
  pipeAssemblies,
  pipeClashes,
  radonBranch,
  radonReport,
  type FoundationLevel,
  moveFoundationSide,
  outlineGaps,
  unalignedFloors,
} from '@ed/geometry';
import {
  ChevronDownRegular,
  ChevronUpRegular,
  EyeRegular,
  DismissRegular,
  PanelLeftContractRegular,
  PanelLeftExpandRegular,
} from '@fluentui/react-icons';
import { type FoundationPart, type SheetGroup, earthLeads } from '@ed/electrical';
import { earthingNetwork } from '@ed/services';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavStore } from '../navigate';
import { useModules } from '../professions';
import { useProjectStore } from '../store';
import { toNumber } from '../ui/number';
import { localToWorld, worldToLocal } from './view';
import { FoundationBrowse } from './FoundationBrowse';
import { FoundationBlocks, toggleBlock } from './FoundationBlocks';
import { type BlockDrawing, type BlockView, NO_BLOCK_VIEW } from './FoundationBlocksMap';
import { courseLevels } from './FoundationLaying';
import { FoundationMesh } from './FoundationMesh';
import { FoundationRebar } from './FoundationRebar';
import { type MeshView, NO_MESH_VIEW } from './FoundationMeshMap';
import { TracePanel } from './FoundationTrace';
import { useFoundationMarks } from './foundationMarks';
import { FoundationMap, type MapTool } from './FoundationMap';
import type { SlabTool } from './FoundationSlab';
import { Pipework } from './Pipework';
import { Radon } from './Radon';
import type { PipeDrawing } from './PipeworkMap';
import { NO_PIPE_VIEW, type PipePick, type PipeView, currentPipes } from './pipeView';
import { BuildingSection } from './BuildingSection';
import type { EarthCutDrawing } from './EarthingCutMap';
import { EarthingPanel } from './EarthingPanel';
import { type FoundationDrawing, FoundationPanel } from './FoundationPanel';
import './foundation-workspace.css';

const fmt = (n: number, digits = 3) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const depth = (l: FoundationLevel) =>
  l.elevationMm === null
    ? {
        services: 'Mezi pasy',
        strips: 'Pod stěnami',
        slab: 'Tloušťka',
        layers: 'Skladba',
        floor: '',
      }[l.kind]
    : (l.elevationMm === 0 ? '±' : l.elevationMm > 0 ? '+' : '') +
      (l.elevationMm / 1000).toLocaleString('cs-CZ', { minimumFractionDigits: 3 }) +
      ' m';

const shapes = {
  floor: 'M8 0V50H13V0M62 0V50H57V0M8 45H62V50H8ZM22 45V15H34V45M41 14H51V30H41Z',
  slab: 'M8 0H62V50H8ZM8 14H62M8 36H62M22 14V36M36 14V36M50 14V36',
  layers:
    'M8 0V50H13V0M62 0V50H57V0M13 1H57M17 15L22 7L28 17ZM39 20L47 10L50 22ZM24 33L33 24L39 35ZM42 40L46 31L53 42Z',
  services: 'M8 0V50H13V0M62 0V50H57V0M13 39H57M22 0V17L35 30H57M28 0V14L38 24H57',
  strips: 'M8 0V20H2V44H19V20H13V0M57 0V20H51V44H68V20H62V0M2 20H19M51 20H68M19 33H51M2 44H68',
};
function Navigator({
  levels,
  current,
  overlay,
  onChoose,
  onOverlay,
  compact,
  onCompact,
  hits,
}: {
  levels: FoundationLevel[];
  current: FoundationLevel;
  overlay: FoundationLevel | undefined;
  onChoose: (l: FoundationLevel) => void;
  onOverlay: (l: FoundationLevel) => void;
  compact: boolean;
  onCompact: () => void;
  /** Úrovně, na kterých je pod připnutým místem prvek nebo kterými vede sledovaná trasa. */
  hits: ReadonlySet<string>;
}) {
  const ref = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  const { t } = useTranslation();
  const index = levels.indexOf(current);
  const change = (l: FoundationLevel | undefined) => {
    if (l) onChoose(l);
    setExpanded(false);
  };
  useEffect(() => {
    const el = ref.current!;
    let last = 0;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey || !e.deltaY || e.target instanceof HTMLSelectElement) return;
      e.preventDefault();
      const now = performance.now();
      if (now - last < 165) return;
      last = now;
      const i = Number(el.dataset['index']) + Math.sign(e.deltaY);
      el.querySelector<HTMLButtonElement>(`[data-order="${i}"]`)?.click();
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  useEffect(() => {
    ref.current
      ?.querySelector('[data-order][aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [index, expanded]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        !['PageUp', 'PageDown'].includes(e.key)
      )
        return;
      if (
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element &&
          e.target.closest('input,textarea,select,table,[contenteditable=true],[role=combobox]'))
      )
        return;
      if (
        e.target !== document.body &&
        !ref.current?.closest('.base-workspace')?.contains(e.target as Node)
      )
        return;
      e.preventDefault();
      const next = levels[index + (e.key === 'PageUp' ? -1 : 1)];
      if (next) onChoose(next);
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [index, levels, onChoose]);
  return (
    <nav className="base-nav" ref={ref} data-index={index} aria-label="Řez domem">
      <div className="base-mobile">
        <button
          aria-label="O úroveň níž"
          disabled={index === levels.length - 1}
          onClick={() => change(levels[index + 1])}
        >
          <ChevronDownRegular />
        </button>
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {current.name}
          <ChevronDownRegular />
        </button>
        <button
          aria-label="O úroveň výš"
          disabled={!index}
          onClick={() => change(levels[index - 1])}
        >
          <ChevronUpRegular />
        </button>
      </div>
      <div className="base-stack" data-open={expanded}>
        <div className="base-caption">
          <h3>Řez domem</h3>
          <button
            aria-expanded={!compact}
            aria-label={compact ? 'Rozbalit řez' : 'Sbalit řez'}
            onClick={onCompact}
          >
            {compact ? <PanelLeftExpandRegular /> : <PanelLeftContractRegular />}
          </button>
        </div>
        <div className="base-levels">
          {levels.map((l, i) => (
            <div key={l.id} className="base-level">
              <button
                className="base-choose"
                data-testid={'level-' + l.id}
                data-order={i}
                aria-pressed={l === current}
                data-hit={hits.has(l.id)}
                aria-description={hits.has(l.id) ? t('foundation.trace.hit') : undefined}
                title={hits.has(l.id) ? `${l.name} · ${t('foundation.trace.hit')}` : l.name}
                aria-label={l.name}
                onClick={() => change(l)}
              >
                <svg viewBox="0 0 70 50" preserveAspectRatio="none" aria-hidden="true">
                  <path
                    d={shapes[l.kind]}
                    stroke="currentColor"
                    fill="currentColor"
                    fillOpacity=".1"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <span>
                  {l.name}
                  <small>{depth(l)}</small>
                </span>
              </button>
              <button
                className="base-eye"
                disabled={l === current}
                aria-label={'Prosvítit ' + l.name}
                title={'Prosvítit ' + l.name}
                data-testid={'overlay-' + l.id}
                aria-pressed={l === overlay}
                onClick={() => {
                  onOverlay(l);
                  setExpanded(false);
                }}
              >
                <EyeRegular />
              </button>
            </div>
          ))}
        </div>
        <small>Kolečkem nad řezem změníte úroveň. Okem prosvítíte podklad.</small>
      </div>
    </nav>
  );
}

export function FoundationWorkspace() {
  const store = useProjectStore();
  const { project: p, commandError, mainView } = store;
  const { t } = useTranslation();
  const disabled = useModules((s) => s.disabled);
  const plan = useMemo(() => foundationPlan(p), [p]);
  const unaligned = useMemo(() => unalignedFloors(p, plan), [p, plan]);
  const localGaps = useMemo(() => outlineGaps(p), [p]);
  const totals = foundationTakeoff(p);
  const [pipeDepth, setPipeDepth] = useState('');
  const [active, setActive] = useState('strips');
  const [draft, setDraft] = useState<Id[] | null>(null);
  const [axes, setAxes] = useState<FoundationDrawing | null>(null);
  const [run, setRun] = useState<Id | null>(null);
  const [slabTool, setSlabTool] = useState<SlabTool | null>(null);
  const [feature, setFeature] = useState<Id | null>(null);
  const [side, setSide] = useState<number | null>(null);
  const stopDrawing = useCallback(() => {
    setAxes((v) => (v?.stripId === null && v.axes.length ? { ...v, active: false } : null));
    setSlabTool(null);
    setLeadPick(null);
    setPipePick(null);
  }, []);
  const [compact, setCompact] = useState(false);
  const [opacity, setOpacity] = useState(28);
  const [overlayId, setOverlay] = useState<string | null>(totals.floorId);
  const [cut, setCut] = useState(false);
  /** Místo zadávání montážní plány krok za krokem. */
  const [site, setSite] = useState(false);
  const [axis, setAxis] = useState<'x' | 'y'>('x');
  const model = useMemo(() => (cut ? placedBuildingModel(p) : null), [cut, p]);
  const [pin, setPin] = useState<Point | null>(null);
  const [following, setFollowing] = useState<{ edgeId: Id; at: Point | null } | null>(null);
  const [traced, setTraced] = useState<Id | null>(null);
  const trace = useMemo(
    () => following && foundationTrace(p, plan, following.edgeId, following.at),
    [following, p, plan],
  );
  const [selected, setSelected] = useState<Id | null>(null);
  const [panel, setPanel] = useState<'edit' | 'mesh' | 'blocks' | 'rebar' | 'bill' | 'earth'>(
    mainView === 'earthing' ? 'earth' : 'edit',
  );
  const [mesh, setMesh] = useState<MeshView>(NO_MESH_VIEW);
  const [blockView, setBlockView] = useState<BlockView>(NO_BLOCK_VIEW);
  const [bars, setBars] = useState<Id | null>(null);
  const [joint, setJoint] = useState<Id | null>(null);
  const marks = useFoundationMarks();
  const [lead, setLead] = useState<Id | null>(null);
  const [leadPick, setLeadPick] = useState<{ done: (at: Point) => void } | null>(null);
  const [pipeUse, setPipeUse] = useState<PipeUse>('sewage');
  const [pipeView, setPipeView] = useState<PipeView>(NO_PIPE_VIEW);
  const [pipePick, setPipePick] = useState<{ key: string; done: (at: Point) => void } | null>(null);
  const [earthCut, setEarthCut] = useState<EarthCutDrawing | null>(null);
  const inspector = useRef<HTMLDivElement>(null);
  /** Kolikrát se přešlo na hledanou část. */
  const [reveal, setReveal] = useState(0);
  const level = plan.levels.find((l) => l.id === active) ?? plan.levels.at(-1);
  const overlay = plan.levels.find((l) => l.id === overlayId && l !== level);
  const onlyEarth = disabled.includes('plan');
  const part = onlyEarth
    ? 'earth'
    : panel === 'edit' ||
        (panel === 'mesh' && level?.kind !== 'slab') ||
        ((panel === 'blocks' || panel === 'rebar') && level?.kind !== 'strips') ||
        (panel === 'earth' && disabled.includes('wiring'))
      ? level?.kind
      : panel;
  const probe = pin && foundationProbe(plan, pin, 25);
  const earth = part === 'earth' && !disabled.includes('wiring');
  useEffect(() => {
    if (inspector.current) inspector.current.scrollTop = 0;
  }, [part, active]);
  const goTo = useCallback((x: FoundationPart) => {
    const levels: Partial<Record<FoundationPart['kind'], string>> = {
      slab: 'slab',
      mesh: 'slab',
      layer: 'layers',
      pipe: 'services',
    };
    setCut(false);
    setSite(false);
    setSlabTool(null);
    setDraft(null);
    setAxes(null);
    setActive(levels[x.kind] ?? 'strips');
    if (x.kind === 'strip') {
      setSelected(x.id);
      setRun(x.runId ?? null);
    }
    if (x.kind === 'blocks') setBlockView({ ...NO_BLOCK_VIEW, ids: x.id ? [x.id] : [] });
    if (x.kind === 'rebar') setBars(x.id);
    if (x.kind === 'mesh') setMesh({ ...NO_MESH_VIEW, layerId: x.id });
    if (x.kind === 'pipe') {
      const { pipework } = useProjectStore.getState().project;
      const run = pipework?.runs.find((r) => r.parts.some((v) => v.id === x.id));
      setPipeUse(run?.use ?? x.use ?? 'sewage');
      setPipeView({ ...NO_PIPE_VIEW, runId: run?.id ?? null, partId: x.id });
    }
    if (x.kind === 'earthing') {
      const { earthwork } = useProjectStore.getState().project;
      const out = earthwork?.leads.some((v) => v.id === x.id);
      setLead(out ? x.id : null);
      setJoint(out ? null : x.id);
    }
    setPanel(
      x.kind === 'blocks' || x.kind === 'rebar' || x.kind === 'mesh'
        ? x.kind
        : x.kind === 'earthing'
          ? 'earth'
          : 'edit',
    );
  }, []);
  const target = useNavStore((s) => s.foundationPart);
  useEffect(() => {
    if (!target) return;
    goTo(target);
    useNavStore.setState({ foundationPart: null });
    setReveal((n) => n + 1);
  }, [target, goTo]);
  // hledaný řádek bývá v dlouhém seznamu pod okrajem panelu
  useEffect(() => {
    if (!reveal) return undefined;
    const row = ['strip-run', 'earth-joint', 'earth-lead', 'pipe-part']
      .map((k) => `[data-testid="${k}"][aria-pressed="true"]`)
      .join();
    // sbalený seznam se rozbalí až po vykreslení výběru
    const frame = requestAnimationFrame(() =>
      inspector.current?.querySelector(row)?.scrollIntoView({ block: 'center' }),
    );
    return () => cancelAnimationFrame(frame);
  }, [reveal]);
  /** Značka zůstane tam, kde sledování začalo. */
  const follow = useCallback(
    (edgeId: Id, at: Point | null) => {
      const start = foundationTrace(p, plan, edgeId, at);
      if (!start) return;
      setFollowing({ edgeId, at });
      setTraced(edgeId);
      setPin(start.origin);
      setCut(false);
      setSite(false);
      setActive((id) => {
        const { levels } = start.steps[0]!;
        return levels.includes(id) ? id : (levels[0] ?? id);
      });
      setPanel('edit');
    },
    [p, plan],
  );
  const wanted = useNavStore((s) => s.foundationTrace);
  useEffect(() => {
    if (!wanted) return;
    follow(wanted, null);
    useNavStore.setState({ foundationTrace: null });
  }, [wanted, follow]);
  const stopTrace = () => {
    setFollowing(null);
    setTraced(null);
  };
  const close = () => store.setMainView('plan');
  if (!level)
    return (
      <div className="workspace-view-status">
        Nejprve přidejte podlaží. <button onClick={close}>Půdorys</button>
      </div>
    );
  const choose = (l: FoundationLevel) => {
    setCut(false);
    setSlabTool(null);
    setPipePick(null);
    if (l === overlay) setOverlay(level.id);
    setActive(l.id);
    setPanel('edit');
  };
  const drawing = () => {
    close();
    if (level.floorId !== store.floorId) store.setFloor(level.floorId);
    if (pin) store.requestFocus([worldToLocal(pin, p.floors[level.floorId]!.placement)]);
  };
  /** Část montážních plánů podle toho, co je právě otevřené. */
  const siteGroup: SheetGroup = earth
    ? 'earthing'
    : part === 'blocks'
      ? 'blocks'
      : part === 'rebar'
        ? 'bars'
        : part === 'mesh'
          ? 'mesh'
          : level.kind === 'slab'
            ? 'slab'
            : level.kind === 'services'
              ? 'pipes'
              : level.kind === 'layers'
                ? 'layers'
                : 'strips';
  const hits = new Set(
    trace
      ? trace.steps.flatMap((x) => x.levels)
      : probe
        ? plan.levels.flatMap((l) => {
            const f = probe.floors.find((x) => x.floorId === l.floorId);
            const hit =
              l.kind === 'floor'
                ? !!(f?.wallIds.length || f?.rooms.length)
                : l.kind === 'services'
                  ? probe.routes.some((r) => plan.routes.find((x) => x.id === r.edgeId)?.below)
                  : l.kind === 'strips'
                    ? probe.strips.length > 0
                    : probe.insideOutline && l.elevationMm !== null;
            return hit ? [l.id] : [];
          })
        : [],
  );
  /** Trasy pod značkou, každá jednou. */
  const underPin = [...new Map(probe?.routes.map((r) => [r.routeId, r.edgeId]))];
  const pipeZ =
    plan.lowerFaceMm !== null && toNumber(pipeDepth) > 0
      ? plan.lowerFaceMm - toNumber(pipeDepth)
      : null;
  const editingWalls = part === 'strips' && draft !== null;
  const drawingAxes = part === 'strips' && !!axes?.active;
  const uses = PIPE_USES.filter((x) => x === 'radon' || !disabled.includes('water'));
  const use = uses.includes(pipeUse) ? pipeUse : 'radon';
  const piping = part === 'services';
  const pipeNow = piping ? currentPipes(p, use, pipeView) : null;
  const radon = piping && use === 'radon' ? radonReport(p) : null;
  const branch =
    radon && pipeView.partId && pipeNow?.a?.parts.some((x) => x.part.id === pipeView.partId)
      ? radonBranch(p, pipeView.partId)
      : null;
  const pipes: PipeDrawing | null = pipeNow && {
    list: pipeAssemblies(p).map((a) => ({
      a,
      placement: p.floors[a.run.floorId]!.placement,
      faint: a.run.use !== use,
    })),
    runId: pipeNow.a?.run.id ?? null,
    partId: pipeView.partId,
    on: pipeNow.on,
    ghost: pipeNow.preview && 'added' in pipeNow.preview ? pipeNow.preview.added : [],
    clashes: pipeClashes(p).filter((x) => x.runId === pipeNow.a?.run.id),
    spot:
      pipeView.spot &&
      localToWorld(
        { x: pipeView.spot.at[0], y: pipeView.spot.at[1] },
        p.floors[pipeView.spot.floorId]!.placement,
      ),
    fields: (radon?.regions ?? []).map((x) => {
      const place = p.floors[radon!.floorId!]!.placement;
      const f = radon!.fields.find((v) => v.field.id === x.fieldId);
      return {
        ...{ key: String(x.index), state: f?.state ?? 'region' },
        name: f?.field.name ?? t('radon.unnamed'),
        polygons: x.traps.map((v) =>
          [
            { x: v.l0, y: v.v0 },
            { x: v.r0, y: v.v0 },
            { x: v.r1, y: v.v1 },
            { x: v.l1, y: v.v1 },
          ].map((k) => localToWorld(k, place)),
        ),
        // název u horního okraje, uprostřed bývá sběrná trubka
        at: localToWorld({ x: x.at.x, y: Math.min(...x.traps.map((v) => v.v0)) }, place),
        on: !!f && !!branch?.fields.includes(f.field.id),
      };
    }),
    trail: new Set(branch?.parts),
    onPart: (runId, partId) => {
      setPipeUse(p.pipework!.runs.find((r) => r.id === runId)!.use);
      setPipeView({ ...NO_PIPE_VIEW, runId, partId });
    },
    onEnd: (runId, on) => setPipeView({ ...pipeView, runId, on, partId: null, draft: null }),
  };
  const picking: PipePick = {
    active: pipePick?.key ?? null,
    start: (key, done) => {
      setCut(false);
      setPipePick({ key, done });
    },
    stop: () => setPipePick(null),
  };
  const placement = p.floors[level.floorId]!.placement;
  const gaps = {
    ends: localGaps.ends.map((v) => localToWorld(v, placement)),
    gaps: localGaps.gaps.map((x) => ({
      a: localToWorld(x.a, placement),
      b: localToWorld(x.b, placement),
      mm: x.mm,
    })),
  };
  const addAxis = (a: Point, b: Point) => {
    if (!axes) return;
    const axis = {
      floorId: level.floorId,
      a: worldToLocal(a, placement),
      b: worldToLocal(b, placement),
    };
    if (axes.stripId) store.dispatch(saveFoundationStrip({ id: axes.stripId, axes: [axis] }));
    else setAxes({ ...axes, axes: [...axes.axes, axis] });
  };
  const base = plan.floors.find((f) => f.floorId === level.floorId)!;
  const mapTool: MapTool | null = drawingAxes
    ? { kind: 'axis', onDone: addAxis }
    : (part === 'slab' || part === 'mesh' || part === 'layers' || part === 'strips') && slabTool
      ? {
          kind: slabTool.kind,
          onDone: (v: Point | Point[]) => {
            slabTool.onDone([v].flat().map((x) => worldToLocal(x, placement)));
            setSlabTool(null);
          },
        }
      : earth && leadPick
        ? {
            kind: 'point',
            onDone: (v) => {
              leadPick.done(worldToLocal(v, placement));
              setLeadPick(null);
            },
          }
        : piping && pipePick
          ? {
              kind: 'point',
              onDone: (v) => {
                pipePick.done(worldToLocal(v, placement));
                setPipePick(null);
              },
            }
          : null;
  const floorHit = probe?.floors.find((f) => f.floorId === level.floorId);
  const hitNames =
    probe &&
    [
      ...(floorHit?.rooms.map((r) => r.name) ?? []),
      ...(floorHit?.wallIds.length ? ['stěna'] : []),
      ...probe.strips.map((r) => p.foundation?.strips.find((s) => s.id === r.stripId)?.name),
      ...probe.routes.map((r) => p.routes[r.routeId]?.label || 'trasa'),
    ].filter(Boolean);
  const meshes = part === 'mesh' ? foundationMeshes(p) : [];
  const meshLayer = meshes.find((x) => x.layer.id === mesh.layerId) ?? meshes[0];
  const layout = part === 'blocks' ? blockLayout(p) : null;
  const onLevel = (x: { floorId: Id }) => x.floorId === level.floorId;
  const courses = layout ? courseLevels(layout) : [];
  const rowAt = (z: number | undefined) =>
    layout?.pieces.filter(
      (x) => Math.round(x.z0) === z && onLevel(layout.lines.find((l) => l.id === x.lineId)!),
    ) ?? [];
  const blocks: BlockDrawing | null = layout && {
    view: blockView,
    faulty: new Set([
      ...foundationBlocks(p).issues.map((x) => x.wallId),
      ...layout.issues.map((x) => x.wallId),
    ]),
    row: blockView.z === null ? [] : rowAt(blockView.z),
    below: blockView.z === null ? [] : rowAt(courses[courses.indexOf(blockView.z) - 1]),
    starts: layout.lines.filter(onLevel),
    placement,
    onPick: (id, piece) => {
      if (piece && id) setBlockView({ ...blockView, ids: [id], piece, mark: null });
      else if (id && blockView.z === null)
        setBlockView({ ...blockView, ids: toggleBlock(blockView.ids, id), mark: null });
    },
  };
  const network = earth || pin ? earthingNetwork(p) : null;
  const jointMarks = (network?.joints ?? []).map((x) => ({
    nodeId: x.nodeId,
    at: localToWorld(x.at, p.floors[x.at.floorId]!.placement),
    ready: !x.issues.length,
    title: t(`earthwork.kind.${x.kind}`),
    ...(x.clamps.planned && {
      name: t('earthwork.clamps.count', { mark: marks.joint(x.nodeId), n: x.clamps.fitted }),
    }),
    zMm: p.floors[x.at.floorId]!.elevationMm + x.at.zMm,
  }));
  const earthMarks = network && {
    list: [
      ...jointMarks,
      ...network.bends
        .filter((x) => x.nodeId === joint)
        .map((x) => ({
          nodeId: x.nodeId,
          at: localToWorld(x.at, p.floors[x.at.floorId]!.placement),
          ready: true,
          title: '',
        })),
    ],
    selected: joint,
    onPick: setJoint,
    leads: earthLeads(p).flatMap(({ lead: x, end, issues, dims }) => {
      if (!end) return [];
      const at = (v: Point) => localToWorld(v, p.floors[end.floorId]!.placement);
      return [
        {
          id: x.id,
          name: x.name,
          at: at(end),
          ready: !issues.length,
          dims: x.id === lead ? dims.map((v) => ({ mm: v.mm, to: at(v.to) })) : [],
        },
      ];
    }),
    lead,
    onLead: setLead,
  };
  const lines = plan.routes.filter((r) => r.below && r.discipline !== 'earthing');
  const amount = level.kind === 'strips' ? totals.strips.reduce((a, s) => a + s.lengthM, 0) : 0;
  const concrete = totals.strips.some((s) => s.concreteM3 === null)
    ? null
    : totals.strips.reduce((a, s) => a + (s.concreteM3 ?? 0), 0);
  const summary = earth
    ? t('earthing.title')
    : level.kind === 'strips'
      ? !totals.strips.length
        ? p.foundation
          ? 'Zatím nejsou zadané žádné pasy.'
          : t('foundation.nothing')
        : `${fmt(amount)} m · ${concrete === null ? 'Neúplný objem betonu' : fmt(concrete) + ' m³ betonu'}`
      : level.kind === 'slab'
        ? totals.slab
          ? `${fmt(totals.slab.areaM2)} m² · ${fmt(totals.slab.concreteM3)} m³ betonu`
          : 'Deska není spočítaná'
        : level.kind === 'layers'
          ? totals.layers.length
            ? `${fmt(totals.layers.reduce((n, x) => n + x.volumeM3, 0))} m³ ve skladbě`
            : 'Vrstvy nejsou spočítané'
          : level.kind === 'services'
            ? `Úseky pod deskou a prostupy · ${lines.length}`
            : `Stěny · ${base.walls.length}   Místnosti · ${base.rooms.length}`;
  return (
    <section
      className="base-workspace"
      aria-label="Základy"
      data-testid="foundation-page"
      data-compact={compact}
      data-earth-only={onlyEarth}
    >
      {!onlyEarth && (
        <Navigator
          compact={compact}
          onCompact={() => setCompact(!compact)}
          levels={plan.levels}
          current={level}
          overlay={overlay}
          onChoose={choose}
          hits={hits}
          onOverlay={(l) => setOverlay(overlay === l ? null : l.id)}
        />
      )}
      <div className="base-drawing">
        {site ? (
          <FoundationBrowse key={siteGroup} group={siteGroup} />
        ) : (
          <>
            <div className="base-top">
              <div>
                <h2>{earth ? 'Uzemnění' : level.name}</h2>
                <span data-testid="base-summary">{summary}</span>
              </div>
              {overlay && (
                <div className="base-overlay-tools">
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={1}
                    value={opacity}
                    aria-label="Viditelnost podkladu"
                    title={opacity + ' %'}
                    onChange={(e) => setOpacity(e.target.valueAsNumber)}
                  />
                  <button
                    className="base-chip"
                    onClick={() => setOverlay(null)}
                    title="Skrýt podklad"
                    aria-label={'Skrýt podklad ' + overlay.name}
                  >
                    <EyeRegular />
                    {overlay.name}
                    <DismissRegular />
                  </button>
                </div>
              )}
            </div>
            <div className="base-stage">
              <FoundationMap
                plan={plan}
                level={level}
                overlay={overlay}
                pin={pin}
                onPin={(v) => {
                  setPin(v);
                  setCut(false);
                  stopTrace();
                }}
                selected={selected}
                onSelect={(id, runId) => {
                  if (id) {
                    setSelected(id);
                    setRun(runId);
                    setPanel('edit');
                  }
                }}
                run={part === 'strips' ? run : null}
                axes={
                  part === 'strips'
                    ? (axes?.axes ?? []).map((x) => ({
                        a: localToWorld(x.a, placement),
                        b: localToWorld(x.b, placement),
                      }))
                    : []
                }
                tool={mapTool}
                feature={feature}
                side={part === 'slab' ? side : null}
                onFeature={(id) => {
                  setFeature(id);
                  if (id) setPanel('edit');
                }}
                onSide={(i, byMm) => {
                  setPanel('edit');
                  setSide(byMm === undefined && i === side ? null : i);
                  if (byMm !== undefined) store.dispatch(moveFoundationSide({ side: i, byMm }));
                }}
                gaps={gaps}
                onStop={stopDrawing}
                mesh={
                  meshLayer
                    ? {
                        layer: meshLayer,
                        others: mesh.both ? meshes.filter((x) => x !== meshLayer) : [],
                        pieces: mesh.preview ?? meshLayer.layer.pieces,
                        piece: mesh.piece,
                        sheet: mesh.sheet,
                        mark: mesh.mark,
                        placement,
                        onPiece: (piece) =>
                          setMesh({
                            ...mesh,
                            mark: null,
                            sheet: null,
                            piece: mesh.preview ? null : piece,
                          }),
                        // tažený díl se zamkne, aby ho další návrh nepřepsal
                        ...(!mesh.preview && {
                          onMove: (index, { u, v }) =>
                            store.dispatch(
                              saveMeshLayer({
                                id: meshLayer.layer.id,
                                pieces: meshLayer.layer.pieces.map((x, i) =>
                                  i === index ? { ...x, u, v, locked: true } : x,
                                ),
                              }),
                            ),
                        }),
                      }
                    : null
                }
                blocks={blocks}
                rebar={
                  part === 'rebar'
                    ? {
                        items: foundationRebar(p).items,
                        floors: p.floors,
                        floorId: level.floorId,
                        selected: bars,
                        onPick: setBars,
                      }
                    : null
                }
                trace={trace && { trace, chosen: traced }}
                earth={earth}
                pipes={pipes}
                joints={earth ? earthMarks : null}
                cut={earth ? earthCut : null}
                opacity={opacity / 100}
                draft={editingWalls ? draft : null}
                toggleWall={(id) =>
                  setDraft((ids) =>
                    !ids ? null : ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id],
                  )
                }
              />
              {pin && model && model.solids.length > 0 && (
                <div className="base-section">
                  <BuildingSection
                    project={p}
                    model={model}
                    cables={[]}
                    items={[]}
                    focus={null}
                    pin={{
                      at: pin,
                      axis,
                      setAxis,
                      onPick: (s) => {
                        if (s.kind === 'footing') {
                          const piece = plan.pieces.find(
                            (x) => x.runId === s.sourceId && x.z0 === s.z0 && x.z1 === s.z1,
                          );
                          setActive('strips');
                          setSelected(piece?.stripId ?? null);
                          setRun(piece?.runId ?? null);
                        } else if (s.kind === 'baseSlab') setActive('slab');
                        else if (s.kind === 'baseLayer') setActive('layers');
                        else if (s.kind === 'formBlock') {
                          setActive('strips');
                          setBlockView({ ...NO_BLOCK_VIEW, ids: [s.sourceId] });
                          setPanel('blocks');
                          return;
                        } else setActive(s.floorId);
                        setPanel('edit');
                      },
                      joints: jointMarks.map((x) => ({
                        ...x,
                        name: x.name ?? marks.joint(x.nodeId),
                      })),
                      onJoint: (id) => {
                        setActive('strips');
                        setLead(null);
                        setJoint(id);
                        setPanel('earth');
                      },
                    }}
                  />
                </div>
              )}
            </div>
          </>
        )}
        {pin && !site && (
          <div className="base-probe" data-testid="base-probe" role="status">
            <b>
              X {fmt(pin.x, 0)} · Y {fmt(pin.y, 0)} mm
            </b>{' '}
            {hitNames?.length
              ? [...new Set(hitNames)].join(' · ')
              : 'Bez stěny, pasu či trasy v místě'}
            <small>Půdorysný průmět · osy tras do 25 mm</small>
            {unaligned.length > 0 && (
              <p role="note" data-testid="base-unaligned">
                ⚠{' '}
                {t('foundation.unaligned', {
                  names: unaligned.map((id) => p.floors[id]!.name).join(', '),
                })}{' '}
                <button onClick={drawing}>{t('foundation.align')}</button>
              </p>
            )}
            {!trace &&
              underPin.map(([routeId, edgeId]) => (
                <button key={routeId} data-testid="base-follow" onClick={() => follow(edgeId, pin)}>
                  {t('foundation.trace.follow', { name: p.routes[routeId]?.label })}
                </button>
              ))}
            {!onlyEarth && (plan.pieces.length > 0 || plan.floors.some((f) => f.walls.length)) && (
              <button data-testid="base-cut" aria-pressed={cut} onClick={() => setCut(!cut)}>
                {cut ? 'Zpět na plán' : 'Řez místem'}
              </button>
            )}
          </div>
        )}
        <div className="base-bottom">
          {p.foundation && !onlyEarth && (
            <button data-testid="base-onsite" aria-pressed={site} onClick={() => setSite(!site)}>
              {t(site ? 'onsite.base.back' : 'onsite.title')}
            </button>
          )}
          {!base.walls.length && !onlyEarth ? (
            <button
              className="primary"
              onClick={() => {
                drawing();
                store.setTool('wall');
                store.updateSettings({ wallType: 'exterior' });
                store.setWallDrawing(true);
              }}
            >
              Nakreslit obrys
            </button>
          ) : (
            <button onClick={drawing}>Otevřít půdorys</button>
          )}
          {p.foundation && (
            <button
              onClick={() => {
                close();
                useNavStore.setState({ model3: { floorId: level.floorId, focus: null } });
              }}
            >
              {t('foundation.show3d')}
            </button>
          )}
        </div>
      </div>
      <div className="base-inspector">
        {!onlyEarth && (
          <div className="base-tabs">
            <button
              aria-pressed={part === level.kind}
              data-testid="base-edit"
              onClick={() => setPanel('edit')}
            >
              {level.kind === 'floor' ? 'Podlaží' : 'Zadání'}
            </button>
            {level.kind === 'strips' && !disabled.includes('wiring') && (
              <button
                aria-pressed={earth}
                data-testid="base-earth"
                onClick={() => setPanel('earth')}
              >
                Uzemnění
              </button>
            )}
            {level.kind === 'strips' && !disabled.includes('plan') && (
              <button
                aria-pressed={part === 'blocks'}
                data-testid="base-blocks"
                onClick={() => {
                  setDraft(null);
                  setAxes(null);
                  setPanel('blocks');
                }}
              >
                {t('foundation.blocks.tab')}
              </button>
            )}
            {level.kind === 'strips' && !disabled.includes('plan') && (
              <button
                aria-pressed={part === 'rebar'}
                data-testid="base-rebar"
                onClick={() => {
                  setDraft(null);
                  setAxes(null);
                  setPanel('rebar');
                }}
              >
                {t('foundation.rebar.tab')}
              </button>
            )}
            {level.kind === 'slab' && !disabled.includes('plan') && (
              <button
                aria-pressed={part === 'mesh'}
                data-testid="base-mesh"
                onClick={() => {
                  setSlabTool(null);
                  setPanel('mesh');
                }}
              >
                {t('foundation.mesh.tab')}
              </button>
            )}
            {!disabled.includes('plan') && (
              <button
                aria-pressed={panel === 'bill'}
                data-testid="base-bill"
                onClick={() => setPanel('bill')}
              >
                Výkaz
              </button>
            )}
          </div>
        )}
        <div className="base-fields" ref={inspector}>
          {commandError && (
            <p role="alert">{t('editor.commandRejected', { message: commandError })}</p>
          )}
          {trace && (
            <TracePanel
              trace={trace}
              levels={plan.levels}
              level={level}
              chosen={traced}
              onChoose={(x, id) => {
                setTraced(x.edgeId);
                setCut(false);
                setActive(id);
              }}
              onSlab={() => {
                setCut(false);
                setActive('slab');
                setPanel('edit');
              }}
              onStop={stopTrace}
            />
          )}
          {earth && (
            <EarthingPanel
              onDraw={drawing}
              joint={joint}
              onJoint={setJoint}
              onCut={setEarthCut}
              leads={{
                selected: lead,
                onSelect: setLead,
                picking: !!leadPick,
                pick: (done) => {
                  setCut(false);
                  setLeadPick(done && { done });
                },
              }}
            />
          )}
          {part === 'floor' && (
            <>
              <h4>{level.name}</h4>
              <p>
                Výška podlahy {depth(level)} · světlá výška{' '}
                {fmt(p.floors[level.floorId]!.clearHeightMm)} mm
              </p>
              <p>
                Prosvětlete další úroveň okem v řezu. Pro úpravu stěn nebo zarovnání podlaží
                otevřete půdorys.
              </p>
              <button
                onClick={() => {
                  drawing();
                  useNavStore.setState({ floorSettings: true });
                }}
              >
                Nastavení podlaží
              </button>
            </>
          )}
          {piping && uses.length > 1 && (
            <div className="base-tabs" role="group" aria-label={t('pipework.uses')}>
              {uses.map((x) => (
                <button
                  key={x}
                  aria-pressed={x === use}
                  data-testid={`pipe-use-${x}`}
                  onClick={() => {
                    setPipeUse(x);
                    setPipeView(NO_PIPE_VIEW);
                    setPipePick(null);
                  }}
                >
                  {t(`pipework.use.${x}`)}
                </button>
              ))}
            </div>
          )}
          {radon && (
            <Radon
              partId={pipeView.partId}
              pick={picking}
              jump={(x) => {
                const run = p.pipework?.runs.find((r) => r.id === x.runId);
                const spotFloor = run?.floorId ?? radon.floorId;
                setPipeUse(run?.use ?? 'radon');
                setPipeView({
                  ...NO_PIPE_VIEW,
                  ...{ runId: run?.id ?? pipeNow?.a?.run.id ?? null, partId: x.partId },
                  spot: x.at && spotFloor ? { floorId: spotFloor, at: x.at } : null,
                });
              }}
            />
          )}
          {piping && (
            <Pipework
              key={use}
              use={use}
              floorId={level.floorId}
              view={pipeView}
              setView={setPipeView}
              pick={picking}
            />
          )}
          {part === 'services' && (
            <>
              <h4>Instalace v základech</h4>
              <p>
                Trasy zasahující pod spodní hranu desky. Bez zadané desky se používá úroveň pod
                skladbou podlahy. Výšky os jsou v mm vůči ±0.
              </p>
              {!disabled.includes('water') && (
                <div className="base-waste">
                  <label>
                    {p.foundation?.slab
                      ? 'Hloubka osy pod spodním lícem desky (mm)'
                      : 'Hloubka osy pod skladbou podlahy (mm)'}
                    <input
                      value={pipeDepth}
                      inputMode="decimal"
                      data-testid="base-pipe-depth"
                      onChange={(e) => setPipeDepth(e.target.value)}
                    />
                  </label>
                  {pipeZ !== null ? (
                    <p>Výška osy {fmt(pipeZ)} mm vůči ±0. Spád upravte v půdorysu.</p>
                  ) : (
                    <p>Zadejte kladnou hloubku podle projektu.</p>
                  )}
                  <button
                    disabled={pipeZ === null}
                    className="primary"
                    data-testid="base-draw-waste"
                    onClick={() => {
                      if (pipeZ === null) return;
                      drawing();
                      store.updateSettings({
                        routeTargetId: null,
                        routeLaying: 'floorConduit',
                        routeZMm: pipeZ - p.floors[level.floorId]!.elevationMm,
                        routePipe: { discipline: 'waste', medium: null },
                        showRoutes: true,
                      });
                      store.setTool('route');
                    }}
                  >
                    Nakreslit kanalizaci
                  </button>
                </div>
              )}
              {lines.map((r) => (
                <div key={r.id} className="base-pipe">
                  <button
                    className="base-line"
                    onClick={() => {
                      const a = p.routeNodes[p.routeEdges[r.id]!.a]!;
                      close();
                      store.setFloor(a.floorId);
                      store.setTool('select');
                      store.updateSettings({ showRoutes: true });
                      store.select({ kind: 'routeEdge', id: r.id });
                      store.requestFocus([{ x: a.x, y: a.y }]);
                    }}
                  >
                    {r.label} · {fmt(r.a.zMm)} → {fmt(r.b.zMm)} mm
                  </button>
                  <button data-testid="base-line-follow" onClick={() => follow(r.id, null)}>
                    {t('foundation.trace.short')}
                  </button>
                </div>
              ))}
            </>
          )}
          {part === 'blocks' && layout && (
            <div className="foundation">
              <FoundationBlocks layout={layout} view={blockView} setView={setBlockView} />
            </div>
          )}
          {part === 'rebar' && (
            <div className="foundation">
              <FoundationRebar selected={bars} onSelect={setBars} />
            </div>
          )}
          {part === 'mesh' && (
            <div className="foundation">
              <FoundationMesh
                view={mesh}
                setView={setMesh}
                tool={slabTool}
                setTool={(v) => {
                  setCut(false);
                  setSlabTool(v);
                }}
              />
            </div>
          )}
          {!disabled.includes('plan') && (
            <FoundationPanel
              draft={draft}
              setDraft={(ids) => {
                setDraft(ids);
                setAxes(null);
                setCut(false);
                setSelected(null);
              }}
              drawing={axes}
              setDrawing={(v) => {
                setAxes(v);
                setDraft(null);
                setCut(false);
                setSelected(v?.stripId ?? null);
                setRun(null);
              }}
              slab={{
                plan,
                tool: slabTool,
                setTool: (v) => {
                  setCut(false);
                  setSlabTool(v);
                },
                feature,
                setFeature,
                side,
                setSide,
                placement,
              }}
              run={run}
              onRun={(strip, id) => {
                setSelected(strip);
                setRun(id);
              }}
              selected={selected}
              part={part ?? ''}
              onClose={close}
              onShow={goTo}
              onPanel={setPanel}
            />
          )}
        </div>
      </div>
    </section>
  );
}
