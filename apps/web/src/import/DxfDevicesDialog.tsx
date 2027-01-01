import { Button } from '@fluentui/react-components';
import { FolderOpenRegular } from '@fluentui/react-icons';
import type { Id, Point } from '@ed/core';
import {
  type DrawingDeviceState,
  type DrawingSymbol,
  drawingDeviceCommands,
  importCircuitLabels,
  planDrawingDevices,
} from '@ed/electrical';
import { applyPlacement, floorWalls, wallOutlines } from '@ed/geometry';
import {
  type DrawingPlacement,
  type DxfDrawing,
  type DxfUnit,
  type LuminaireRow,
  type SymbolPower,
  DxfError,
  alignByPoints,
  blockKey,
  drawingWallNodes,
  dxfDrawing,
  dxfMmPerPt,
  groupBlocks,
  luminaireFor,
  matchDrawing,
  parseLuminaireList,
  symbolsFromBlocks,
} from '@ed/import';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { CATALOG_GROUPS, catalogGroupOf } from '../catalog-groups';
import { readPriceSheets } from '../priceFile';
import { useProjectStore, userCtx } from '../store';
import { NumberInput } from '../ui/number-field';
import { Window } from '../ui/window';
import { DxfNotes, DxfUnitSelect } from './DxfParts';
import { type CanvasLayer, type CanvasMark, PlanCanvas, boundsOf } from './PlanCanvas';
import { drawingCircuits } from './dxfCircuits';
import { loadBlockCodes, saveBlockCodes } from './blockPrefs';

interface Loaded {
  fileName: string;
  dxf: DxfDrawing;
}

/** Úhel svítidla bez zadané křivky, stejný jako v modelu osvětlení. */
const BEAM_DEG = 120;
const COLOR: Record<DrawingDeviceState, string> = {
  place: '#12a150',
  exists: '#667085',
  repeated: '#667085',
  noWall: '#dc2626',
  outside: '#d97706',
  unsupported: '#dc2626',
};
const SELECTED = '#ff7a00';
const SKIPPED = ['noWall', 'outside', 'exists', 'repeated', 'unsupported'] as const;

/**
 * Prvky z výkresu elektroinstalace v DXF: uživatel určí, která značka je který prvek, výkres se
 * zarovná se stěnami podlaží a prvky se vloží jako návrh ke kontrole v jednom kroku zpět.
 */
export function DxfDevicesDialog(props: {
  /** Výkres z právě dokončeného importu půdorysu. */
  initial?: Loaded | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { project: p, floorId, batch } = useProjectStore();
  const { byCode } = useCatalog();
  const fileInput = useRef<HTMLInputElement>(null);
  const listInput = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(props.initial ?? null);
  const [unit, setUnit] = useState<DxfUnit>(props.initial?.dxf.unit ?? 'mm');
  const [error, setError] = useState<string | null>(null);
  const [remembered] = useState(loadBlockCodes);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [powers, setPowers] = useState<Record<string, SymbolPower>>({});
  const [list, setList] = useState<{ name: string; rows: LuminaireRow[] } | null>(null);
  const [listError, setListError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [outside, setOutside] = useState(false);
  const [connect, setConnect] = useState(true);
  /** Ruční zarovnání: střídavě bod ve výkresu a tentýž bod na podlaží. */
  const [picks, setPicks] = useState<Point[] | null>(null);
  const [manual, setManual] = useState<DrawingPlacement | null>(null);

  const floor = floorId ? p.floors[floorId] : undefined;
  const itemOf = (code: string) => byCode.get(code) ?? null;

  const reset = (next: Loaded | null) => {
    setLoaded(next);
    if (next) setUnit(next.dxf.unit);
    setCodes({});
    setPowers({});
    setManual(null);
    setPicks(null);
    setSelected(null);
  };
  const open = (bytes: Uint8Array, fileName: string) => {
    try {
      const dxf = dxfDrawing(bytes);
      reset({ fileName, dxf });
      setError(dxf.inserts.length ? null : t('dxfDevices.noBlocks'));
    } catch (e) {
      reset(null);
      setError(t(`import.error.dxf.${e instanceof DxfError ? e.code : 'format'}`));
    }
  };
  const openList = (bytes: Uint8Array, name: string) => {
    const sheets = readPriceSheets(bytes);
    const rows =
      typeof sheets === 'string'
        ? []
        : sheets.flatMap((s) =>
            parseLuminaireList(s.rows.map((r) => r.map((c) => (c == null ? '' : String(c))))),
          );
    setListError(rows.length === 0);
    if (rows.length) setList({ name, rows });
  };

  const dxf = loaded?.dxf;
  const mm = dxf ? dxfMmPerPt(dxf, unit) : 1;
  const groups = useMemo(() => (dxf ? groupBlocks(dxf.inserts, mm) : []), [dxf, mm]);
  const codeFor = (block: string): string => {
    const k = blockKey(block);
    const g = groups.find((x) => blockKey(x.block) === k);
    const code = codes[k] ?? remembered[k] ?? g?.suggestion ?? '';
    return byCode.has(code) ? code : '';
  };
  const powerFor = (block: string): SymbolPower => {
    const k = blockKey(block);
    const own = groups.find((x) => blockKey(x.block) === k)?.power;
    const row = list ? luminaireFor(block, list.rows) : null;
    return (
      powers[k] ?? {
        watts: row?.watts ?? own?.watts ?? null,
        lumens: row?.lumens ?? own?.lumens ?? null,
      }
    );
  };

  // ---------------------------------------------------------------- zarovnání
  const walls = useMemo(() => (floorId ? floorWalls(p, floorId) : []), [p, floorId]);
  const outlines = useMemo(() => [...wallOutlines(walls).values()], [walls]);
  const auto = useMemo(() => {
    if (!dxf || walls.length === 0) return null;
    const nodes = Object.values(p.wallNodes).filter((n) => n.floorId === floorId);
    return matchDrawing(drawingWallNodes(dxf.page, mm), nodes);
  }, [dxf, mm, walls, p.wallNodes, floorId]);
  const placement: DrawingPlacement | null = manual ?? auto;
  const pairs =
    picks?.length === 4 ? alignByPoints([picks[0]!, picks[1]!], [picks[2]!, picks[3]!]) : null;
  const addPick = (at: Point) => {
    const next = [...(picks?.length === 4 ? [] : (picks ?? [])), at];
    if (next.length === 4) {
      const r = alignByPoints([next[0]!, next[1]!], [next[2]!, next[3]!]);
      if (r.ok) {
        setManual(r.placement);
        setPicks(null);
        return;
      }
    }
    setPicks(next);
  };
  const picking = picks && picks.length < 4 ? (picks.length % 2 === 0 ? 'drawing' : 'floor') : null;

  // ---------------------------------------------------------------- návrh
  const mapping = groups.map((g) => [blockKey(g.block), codeFor(g.block)] as const);
  const mappingKey = JSON.stringify([mapping, groups.map((g) => powerFor(g.block))]);
  const symbols = useMemo((): DrawingSymbol[] => {
    if (!dxf || !placement) return [];
    const byBlock = new Map(mapping);
    const toFloor = (q: Point) => applyPlacement({ x: q.x * mm, y: q.y * mm }, placement);
    return symbolsFromBlocks(dxf.inserts, groups, (b) => byBlock.get(blockKey(b)) || null).map(
      (s): DrawingSymbol => {
        const block = dxf.inserts[s.insert]!.block;
        const { watts, lumens } = powerFor(block);
        const light = byCode.get(s.code)?.category === 'luminaire' && watts && lumens;
        return {
          code: s.code,
          at: toFloor(s.at),
          center: toFloor(s.center),
          rotationDeg: Math.round(s.angleDeg + placement.rotationDeg),
          heightMm: s.heightMm,
          label: s.label,
          source: block,
          ...(light ? { light: { watts, lumens, beamDeg: BEAM_DEG } } : {}),
        };
      },
    );
    // přiřazení a příkony jsou v mappingKey, ostatní funkce z nich jen čtou
  }, [dxf, mm, groups, placement, mappingKey, byCode]);
  const plan = useMemo(
    () =>
      floorId
        ? planDrawingDevices(p, floorId, symbols, (c) => byCode.get(c) ?? null, { outside })
        : [],
    [p, floorId, symbols, byCode, outside],
  );
  const count = (state: DrawingDeviceState) => plan.filter((d) => d.state === state).length;
  const placed = count('place');
  const assigned = mapping.filter(([, c]) => c).length;
  const noPower = plan.filter((d) => {
    const s = symbols[d.symbol]!;
    return d.state === 'place' && byCode.get(s.code)?.category === 'luminaire' && !s.light;
  }).length;

  const circuits = useMemo(
    () => (dxf && placement && floorId ? drawingCircuits(p, floorId, dxf, mm, placement) : null),
    [dxf, mm, placement, floorId, p],
  );

  const apply = () => {
    if (!floorId) return;
    const commands = drawingDeviceCommands(p, floorId, symbols, plan, itemOf, userCtx, (source) =>
      t('dxfDevices.reason', { block: source, file: loaded?.fileName ?? '' }),
    );
    if (circuits && connect) commands.push(importCircuitLabels(circuits));
    useProjectStore.setState({ commandError: null });
    batch(commands, t('dxfDevices.undoLabel'));
    const failed = useProjectStore.getState().commandError;
    if (failed) return failed;
    saveBlockCodes(Object.fromEntries(mapping));
    // varování právě dokončeného importu půdorysu zůstanou
    const { review, openReview } = useProjectStore.getState();
    openReview(floorId as Id, [...(props.initial ? review.notes : []), ...notes]);
    props.onClose();
    return null;
  };
  const notes = [
    ...SKIPPED.filter((s) => count(s)).map((s) =>
      t(`dxfDevices.skipped.${s}`, { count: count(s) }),
    ),
    ...(noPower ? [t('dxfDevices.noPower', { count: noPower })] : []),
  ];

  // ---------------------------------------------------------------- náhledy
  const view = useDeferredValue(selected);
  const drawing = useMemo(() => {
    if (!dxf) return null;
    const path = new Path2D();
    const corners: Point[] = [];
    for (const q of dxf.page.paths) {
      if (q.style.fill) continue;
      for (const s of q.segments) {
        path.moveTo(s.a.x * mm, s.a.y * mm);
        if (s.kind === 'line') path.lineTo(s.b.x * mm, s.b.y * mm);
        else
          path.bezierCurveTo(
            s.c1.x * mm,
            s.c1.y * mm,
            s.c2.x * mm,
            s.c2.y * mm,
            s.b.x * mm,
            s.b.y * mm,
          );
        corners.push({ x: s.a.x * mm, y: s.a.y * mm }, { x: s.b.x * mm, y: s.b.y * mm });
      }
    }
    return { path, corners, bounds: boundsOf(corners, 300) };
  }, [dxf, mm]);
  const drawingLayers = useMemo(
    (): CanvasLayer[] => (drawing ? [{ path: drawing.path, color: '#98a2b3', widthPx: 1 }] : []),
    [drawing],
  );
  const drawingMarks = useMemo((): CanvasMark[] => {
    if (!dxf) return [];
    const byBlock = new Map(mapping);
    const center = (i: number): Point => {
      const s = dxf.inserts[i]!;
      return s.box
        ? { x: ((s.box.x0 + s.box.x1) / 2) * mm, y: ((s.box.y0 + s.box.y1) / 2) * mm }
        : { x: s.at.x * mm, y: s.at.y * mm };
    };
    return [
      ...groups.flatMap((g): CanvasMark[] => {
        const on = view === blockKey(g.block);
        if (!on && !byBlock.get(blockKey(g.block))) return [];
        return g.inserts.map((i) => ({
          ...center(i),
          color: on ? SELECTED : '#2563eb',
          radiusPx: on ? 6 : 3.5,
        }));
      }),
      ...(picks ?? [])
        .filter((_, i) => i % 2 === 0)
        .map((q, i) => ({ ...q, color: '#dc2626', radiusPx: 5, text: String(i + 1) })),
    ];
  }, [dxf, mm, groups, view, picks, mappingKey]);

  const plot = useMemo(() => {
    const path = new Path2D();
    const corners: Point[] = [];
    for (const o of outlines) {
      o.forEach((q, i) => (i ? path.lineTo(q.x, q.y) : path.moveTo(q.x, q.y)));
      path.closePath();
      corners.push(...o);
    }
    return { path, corners, bounds: boundsOf(corners, 500) };
  }, [outlines]);
  const floorLayers = useMemo((): CanvasLayer[] => {
    const own: CanvasLayer = { path: plot.path, color: '#c7d2e5', widthPx: 1, fill: true };
    if (!drawing || !placement) return [own];
    const a = (placement.rotationDeg * Math.PI) / 180;
    return [
      own,
      {
        path: drawing.path,
        color: 'rgb(71 84 103 / 45%)',
        widthPx: 0.8,
        transform: {
          a: Math.cos(a),
          b: Math.sin(a),
          c: -Math.sin(a),
          d: Math.cos(a),
          e: placement.offsetMm.x,
          f: placement.offsetMm.y,
        },
      },
    ];
  }, [plot, drawing, placement]);
  const floorMarks = useMemo(
    (): CanvasMark[] => [
      ...plan.map((d) => {
        const on = view === blockKey(symbols[d.symbol]!.source);
        return { ...d.at, color: on ? SELECTED : COLOR[d.state], radiusPx: on ? 6 : 4.5 };
      }),
      ...(picks ?? [])
        .filter((_, i) => i % 2 === 1)
        .map((q, i) => ({ ...q, color: '#dc2626', radiusPx: 5, text: String(i + 1) })),
    ],
    [plan, symbols, view, picks],
  );

  const options = useMemo(() => {
    const items = [...byCode.values()].filter((i) => i.mounting !== 'din');
    return CATALOG_GROUPS.map((g) => ({
      id: g.id,
      items: items.filter((i) => catalogGroupOf(i) === g.id),
    })).filter((g) => g.items.length);
  }, [byCode]);
  const lights = groups.some((g) => byCode.get(codeFor(g.block))?.category === 'luminaire');
  const reason = !floor
    ? t('home.need.floor')
    : !walls.length
      ? t('dxfDevices.needWalls')
      : !placement
        ? t('dxfDevices.needAlign')
        : !assigned
          ? t('dxfDevices.needAssign')
          : !placed
            ? t('dxfDevices.nothingToPlace')
            : undefined;

  return (
    <Window
      className="modal import-dialog dxf-devices"
      data-testid="dxf-devices-dialog"
      label={t('dxfDevices.title')}
      onClose={props.onClose}
      kind="draft"
      dirty={!!loaded}
      ask={t('window.discardImport')}
      closeLabel={t('window.cancel')}
      save={
        loaded
          ? {
              label: placed
                ? t('dxfDevices.confirm', { count: placed })
                : t('dxfDevices.confirmNone'),
              testId: 'dxf-devices-confirm',
              run: apply,
              closesItself: true,
              reason,
            }
          : undefined
      }
    >
      <p className="hint">{t('dxfDevices.intro', { floor: floor?.name ?? '?' })}</p>
      <div className="file">
        <Button
          appearance={loaded ? 'secondary' : 'primary'}
          icon={<FolderOpenRegular />}
          disabled={!floor}
          onClick={() => fileInput.current?.click()}
        >
          {t('dxfDevices.chooseFile')}
        </Button>
        <span className="meta">{loaded?.fileName ?? t('import.noFile')}</span>
        <input
          ref={fileInput}
          type="file"
          accept=".dxf,.dwg"
          hidden
          data-testid="dxf-devices-file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) open(new Uint8Array(await f.arrayBuffer()), f.name);
          }}
        />
      </div>
      <div className="dxf-devices-unit">
        {loaded && <DxfUnitSelect value={unit} onChange={(u) => (setUnit(u), setManual(null))} />}
      </div>
      {error && (
        <p className="error" data-testid="dxf-devices-error">
          {error}
        </p>
      )}
      {floor && !walls.length && <p className="warning">{t('dxfDevices.needWalls')}</p>}
      {loaded && groups.length > 0 && (
        <>
          <DxfNotes dxf={loaded.dxf} />
          <div className="dxf-devices-plans">
            <figure>
              <figcaption>{t('dxfDevices.drawing')}</figcaption>
              <PlanCanvas
                label={t('dxfDevices.drawing')}
                testId="dxf-devices-drawing"
                bounds={drawing!.bounds}
                layers={drawingLayers}
                marks={drawingMarks}
                snap={drawing!.corners}
                onPick={picking === 'drawing' ? addPick : undefined}
              />
            </figure>
            <figure>
              <figcaption>{floor?.name}</figcaption>
              <PlanCanvas
                label={floor?.name ?? ''}
                testId="dxf-devices-floor"
                bounds={plot.bounds}
                layers={floorLayers}
                marks={floorMarks}
                snap={plot.corners}
                onPick={picking === 'floor' ? addPick : undefined}
              />
            </figure>
          </div>
          <div className="row" data-testid="dxf-devices-align">
            <span className={placement || picks ? 'meta' : 'warning'}>
              {picks
                ? pairs && !pairs.ok
                  ? t(`dxfDevices.align.${pairs.reason}`, {
                      pct: Math.round(Math.abs(pairs.ratio - 1) * 100),
                    })
                  : t(`dxfDevices.align.pick.${picks.length}`)
                : manual
                  ? t('dxfDevices.align.manual')
                  : auto
                    ? t('dxfDevices.align.auto', { matched: auto.matched, total: auto.total })
                    : t('dxfDevices.align.none')}
            </span>
            {walls.length > 0 && (
              <button
                data-testid="dxf-devices-align-points"
                aria-pressed={!!picks}
                onClick={() => setPicks(picks ? null : [])}
              >
                {t(picks ? 'dxfDevices.align.cancel' : 'dxfDevices.align.points')}
              </button>
            )}
            {manual && auto && !picks && (
              <button onClick={() => setManual(null)}>{t('dxfDevices.align.useAuto')}</button>
            )}
          </div>

          <table className="dxf-devices-table">
            <thead>
              <tr>
                <th>{t('dxfDevices.block')}</th>
                <th className="num">{t('dxfDevices.count')}</th>
                <th>{t('dxfDevices.device')}</th>
                <th>{t('dxfDevices.watts')}</th>
                <th>{t('dxfDevices.lumens')}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const k = blockKey(g.block);
                const code = codeFor(g.block);
                const light = byCode.get(code)?.category === 'luminaire';
                const power = powerFor(g.block);
                const show = { onMouseEnter: () => setSelected(k), onFocus: () => setSelected(k) };
                return (
                  <tr
                    key={k}
                    data-testid={`dxf-block-${g.block}`}
                    className={code ? undefined : 'muted'}
                    {...show}
                    onMouseLeave={() => setSelected(null)}
                    onBlur={() => setSelected(null)}
                  >
                    <td>
                      <strong>{g.block}</strong>
                      <span className="meta"> {g.layers.join(', ')}</span>
                    </td>
                    <td className="num">{g.inserts.length}×</td>
                    <td>
                      <select
                        aria-label={t('dxfDevices.deviceFor', { block: g.block })}
                        value={code}
                        onChange={(e) => setCodes({ ...codes, [k]: e.target.value })}
                      >
                        <option value="">{t('dxfDevices.ignore')}</option>
                        {options.map((o) => (
                          <optgroup key={o.id} label={t(`catalog.group.${o.id}`)}>
                            {o.items.map((i) => (
                              <option key={i.code} value={i.code}>
                                {i.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </td>
                    {(['watts', 'lumens'] as const).map((f) => (
                      <td key={f}>
                        {light && (
                          <NumberInput
                            label=""
                            ariaLabel={t(`dxfDevices.${f}For`, { block: g.block })}
                            above={0}
                            value={power[f]}
                            onCommit={(v) => setPowers({ ...powers, [k]: { ...power, [f]: v } })}
                          />
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>

          {lights && (
            <div className="file">
              <Button onClick={() => listInput.current?.click()}>
                {t('dxfDevices.chooseList')}
              </Button>
              <span className="meta" data-testid="dxf-devices-list">
                {listError
                  ? t('dxfDevices.listError')
                  : list
                    ? t('dxfDevices.listLoaded', { name: list.name, count: list.rows.length })
                    : t('dxfDevices.listHint')}
              </span>
              <input
                ref={listInput}
                type="file"
                accept=".csv,.txt,.xlsx"
                hidden
                data-testid="dxf-devices-list-file"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) openList(new Uint8Array(await f.arrayBuffer()), f.name);
                }}
              />
            </div>
          )}
          {(outside || count('outside') > 0) && (
            <label className="check">
              <input
                type="checkbox"
                data-testid="dxf-devices-outside"
                checked={outside}
                onChange={(e) => setOutside(e.target.checked)}
              />
              {t('dxfDevices.outside')}
            </label>
          )}
          {circuits && (
            <label className="check">
              <input
                type="checkbox"
                data-testid="dxf-devices-connect"
                checked={connect}
                onChange={(e) => setConnect(e.target.checked)}
              />
              {t('dxfDevices.connect', { count: circuits.labels.length })}
            </label>
          )}
          {placement && assigned > 0 && (
            <ul className="import-warnings" data-testid="dxf-devices-summary">
              <li>{t('dxfDevices.placed', { count: placed })}</li>
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </Window>
  );
}
