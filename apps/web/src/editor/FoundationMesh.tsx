import {
  type Command,
  type Id,
  type MeshLayer,
  type MeshOverlap,
  type MeshSheet,
  type Point,
  removeMeshLayer,
  removeMeshSheet,
  saveMeshLayer,
  saveMeshSheet,
} from '@ed/core';
import {
  type MeshIssue,
  type MeshLayerResult,
  type MeshPlace,
  type MeshProposal,
  cutsOf,
  foundationMeshes,
} from '@ed/geometry';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { startMeshPlan } from '../compute/mesh';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { EditTable } from './EditTable';
import { type MeshView, NO_MESH_VIEW, sheetColor } from './FoundationMeshMap';
import { Disclosure } from './FoundationRuns';
import type { SlabTool } from './FoundationSlab';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

interface Props {
  view: MeshView;
  setView: (v: MeshView) => void;
  tool: SlabTool | null;
  setTool: (v: SlabTool | null) => void;
}

/** Vrstvy sítě v desce, jejich přesahy, pokládka a nářez. */
export function FoundationMesh({ view, setView, tool, setTool }: Props) {
  const { t } = useTranslation();
  const { project: p, batch } = useProjectStore();
  const marks = useFoundationMarks();
  const f = p.foundation;
  const layers = foundationMeshes(p);
  const current = layers.find((x) => x.layer.id === view.layerId) ?? layers[0];
  const slab = f?.slab;
  const add = (names: string[]) => {
    // víc vrstev najednou je jeden krok zpět
    const commands: Command[] = names.map((name, i) =>
      saveMeshLayer({
        name,
        position: i === 0 && !layers.length ? 'bottom' : i === 1 || layers.length ? 'top' : 'other',
        sheetId: f?.sheets[0]?.id ?? null,
      }),
    );
    batch(commands, t('foundation.mesh.add'));
  };
  const oldNames = Array.from({ length: slab?.meshLayers ?? 1 }, (_, i) =>
    i < 2
      ? t(i ? 'foundation.mesh.topName' : 'foundation.mesh.bottomName')
      : t('foundation.mesh.otherName', { n: i + 1 }),
  );
  return (
    <div data-testid="foundation-mesh">
      <h4>{t('foundation.mesh.title')}</h4>
      <p className="hint">{t('foundation.mesh.hint')}</p>
      {!layers.length && slab?.mesh && (
        <p>{t('foundation.mesh.takeHint', { name: slab.mesh, n: slab.meshLayers })}</p>
      )}
      {layers.length > 0 && (
        <ul className="foundation-runs">
          {layers.map((x) => (
            <li key={x.layer.id}>
              <button
                type="button"
                aria-pressed={x === current}
                data-testid="mesh-layer"
                onClick={() => {
                  setTool(null);
                  setView({ ...NO_MESH_VIEW, both: view.both, layerId: x.layer.id });
                }}
              >
                <b>
                  {marks.mesh(x.layer.id)} · {x.layer.name}
                </b>
                <small>
                  {x.done
                    ? t('foundation.mesh.state.done', { n: x.check!.sheets })
                    : x.check
                      ? t('foundation.mesh.state.issues', { n: x.check.issues.length })
                      : t('foundation.mesh.state.empty')}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="foundation-picks">
        <Action
          small
          data-testid="mesh-add"
          onClick={() =>
            add(
              layers.length
                ? [t('foundation.mesh.otherName', { n: layers.length + 1 })]
                : slab?.mesh
                  ? oldNames
                  : oldNames.slice(0, 1),
            )
          }
        >
          {t(!layers.length && slab?.mesh ? 'foundation.mesh.take' : 'foundation.mesh.add')}
        </Action>
      </div>
      <Sheets sheets={f?.sheets ?? []} used={new Set(layers.map((x) => x.layer.sheetId))} />
      {current && (
        <Layer
          key={current.layer.id}
          value={current}
          view={view}
          setView={setView}
          tool={tool}
          setTool={setTool}
          several={layers.length > 1}
        />
      )}
    </div>
  );
}

const SHEET_NUMBERS = ['pitchLMm', 'pitchWMm', 'wireLMm', 'wireWMm', 'kgPerPiece'] as const;
const ENDS = ['l0', 'l1', 'w0', 'w1'] as const;

/** Typy tabulí z katalogu výrobce. */
function Sheets({ sheets, used }: { sheets: MeshSheet[]; used: Set<Id | null> }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [d, set] = useState({ name: '', lengthMm: '', widthMm: '' });
  const [l, w] = [toNumber(d.lengthMm || 'x'), toNumber(d.widthMm || 'x')];
  const ready = !!d.name.trim() && l > 0 && w > 0;
  return (
    <Disclosure
      reveal={!sheets.length}
      testId="mesh-sheets"
      summary={t('foundation.mesh.sheets', { n: sheets.length })}
    >
      {sheets.map((x) => (
        <Sheet key={x.id} value={x} used={used.has(x.id)} />
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          dispatch(saveMeshSheet({ name: d.name.trim(), lengthMm: l, widthMm: w }));
          set({ name: '', lengthMm: '', widthMm: '' });
        }}
      >
        {(['name', 'lengthMm', 'widthMm'] as const).map((k) => (
          <label key={k}>
            {t(`foundation.mesh.field.${k}`)}
            <input
              value={d[k]}
              {...(k !== 'name' && { inputMode: 'decimal' as const })}
              data-testid={`sheet-new-${k}`}
              onChange={(e) => set({ ...d, [k]: e.target.value })}
            />
          </label>
        ))}
        <button disabled={!ready} data-testid="sheet-add">
          {t('foundation.mesh.saveSheet')}
        </button>
      </form>
    </Disclosure>
  );
}

function Sheet({ value: x, used }: { value: MeshSheet; used: boolean }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const save = (c: Partial<Omit<MeshSheet, 'id'>>) => dispatch(saveMeshSheet({ id: x.id, ...c }));
  // konce platí jen všechny čtyři najednou, rozepsané se drží v panelu
  const [ends, setEnds] = useState<Partial<NonNullable<MeshSheet['ends']>>>(x.ends ?? {});
  return (
    <details data-testid="mesh-sheet">
      <summary>
        {x.name} · {t('foundation.mesh.sheetSize', { l: fmt(x.lengthMm), w: fmt(x.widthMm) })}
      </summary>
      <div className="heat-fields">
        <TextField
          label={t('foundation.mesh.field.name')}
          value={x.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <TextField
          label={t('foundation.mesh.field.maker')}
          value={x.maker}
          onCommit={(v) => save({ maker: v.trim() })}
        />
        {(['lengthMm', 'widthMm'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.mesh.field.${k}`)}
            min={1}
            value={x[k]}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        {SHEET_NUMBERS.map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`foundation.mesh.field.${k}`)}
            min={0.1}
            value={x[k]}
            placeholder={t('foundation.unset')}
            testId={`sheet-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        {ENDS.map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`foundation.mesh.end.${k}`)}
            min={0}
            value={ends[k] ?? null}
            placeholder={t('foundation.unset')}
            testId={`sheet-end-${k}`}
            onCommit={(v) => {
              const next = { ...ends, [k]: v ?? undefined };
              setEnds(next);
              const { l0, l1, w0, w1 } = next;
              const all =
                l0 !== undefined && l1 !== undefined && w0 !== undefined && w1 !== undefined;
              if (all) save({ ends: { l0, l1, w0, w1 } });
              else if (x.ends) save({ ends: null });
            }}
          />
        ))}
        <OptionalNumberField
          label={t('foundation.mesh.field.perPack')}
          integer
          min={1}
          value={x.perPack}
          placeholder={t('foundation.unset')}
          onCommit={(perPack) => save({ perPack })}
        />
        <NumberField
          label={t('foundation.mesh.field.cutLossMm')}
          min={0}
          value={x.cutLossMm}
          onCommit={(cutLossMm) => save({ cutLossMm })}
        />
        <TextField
          label={t('foundation.mesh.field.source')}
          value={x.source}
          onCommit={(v) => save({ source: v.trim() })}
        />
      </div>
      <p className="hint">{t('foundation.mesh.endsHint')}</p>
      <h5>{t('foundation.mesh.stock')}</h5>
      <EditTable<MeshSheet['stock'][number]>
        testId="sheet-stock"
        columns={[
          { key: 'lengthMm', label: t('foundation.mesh.field.lengthMm') },
          { key: 'widthMm', label: t('foundation.mesh.field.widthMm') },
          { key: 'count', label: t('foundation.mesh.stockCount') },
        ]}
        rows={x.stock}
        addLabel={t('foundation.mesh.stockAdd')}
        onChange={(stock) => save({ stock })}
      />
      {!used && (
        <Action small kind="danger" onClick={() => dispatch(removeMeshSheet({ id: x.id }))}>
          {t('foundation.mesh.removeSheet')}
        </Action>
      )}
    </details>
  );
}

/** Dvě tabule přes sebe s kótou přesahu v obou směrech. */
function LapSketch({ value }: { value: MeshLayerResult }) {
  const { laps, sheet } = value;
  if (!laps || !sheet || value.tooBig.length) return null;
  const k = 90 / Math.max(sheet.lengthMm, sheet.widthMm);
  const [l, w] = [sheet.lengthMm * k, sheet.widthMm * k];
  // malý přesah musí zůstat vidět, číslo platí
  const [a, b] = [Math.max(8, laps.l.edgeMm * k), Math.max(8, laps.w.edgeMm * k)];
  const box = (x: number, y: number, color: string) => (
    <rect x={x} y={y} width={l} height={w} fill={color} fillOpacity=".18" stroke={color} />
  );
  return (
    <svg
      viewBox={`-6 -20 ${2 * l - a + 70} ${2 * w - b + 32}`}
      className="mesh-lap"
      role="img"
      aria-label={`${fmt(laps.l.edgeMm)} mm, ${fmt(laps.w.edgeMm)} mm`}
      data-testid="mesh-lap"
    >
      {box(0, 0, '#1672c5')}
      {box(l - a, 0, '#c65302')}
      {box(0, w - b, '#00867a')}
      <path
        d={`M${l - a} -5H${l}m0 -4v8M${l - a} -9v8M${2 * l - a + 8} ${w - b}V${w}m-4 0h8M${2 * l - a + 4} ${w - b}h8`}
        stroke="#16232f"
        fill="none"
      />
      <text x={l - a / 2} y={-10} textAnchor="middle" fontSize="9">
        {fmt(laps.l.edgeMm)}
      </text>
      <text x={2 * l - a + 15} y={w - b / 2 + 3} fontSize="9">
        {fmt(laps.w.edgeMm)}
      </text>
    </svg>
  );
}

function Layer({
  value: x,
  view,
  setView,
  tool,
  setTool,
  several,
}: Props & { value: MeshLayerResult; several: boolean }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { layer, sheet, laps } = x;
  const [linked, setLinked] = useState(!layer.overlap || layer.overlap.l === layer.overlap.w);
  const save = (c: Partial<Omit<MeshLayer, 'id' | 'pieces'>>) => {
    setView({ ...view, preview: null, mark: null });
    return dispatch(saveMeshLayer({ id: layer.id, ...c }));
  };
  const overlap = layer.overlap;
  const setLap = (c: Partial<MeshOverlap>) =>
    save({ overlap: { unit: 'mesh', rule: 'edges', l: 0, w: 0, ...overlap, ...c } });
  const draw = (done: (points: Point[]) => void) =>
    tool ? setTool(null) : setTool({ kind: 'polygon', what: 'outline', onDone: done });
  return (
    <fieldset data-testid="mesh-form">
      <legend>{layer.name}</legend>
      <div className="heat-fields">
        <TextField
          label={t('foundation.mesh.field.name')}
          value={layer.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <SelectField
          label={t('foundation.mesh.sheet')}
          value={layer.sheetId ?? ''}
          testId="mesh-sheet-pick"
          options={[
            ['', t('foundation.mesh.noSheet')],
            ...p.foundation!.sheets.map((s): [string, string] => [
              s.id,
              `${s.name} · ${fmt(s.lengthMm)} × ${fmt(s.widthMm)}`,
            ]),
          ]}
          onChange={(v) => save({ sheetId: (v || null) as Id | null })}
        />
        <SelectField
          label={t('foundation.mesh.field.position')}
          value={layer.position}
          options={(['bottom', 'top', 'other'] as const).map((k) => [k, t(`foundation.mesh.${k}`)])}
          onChange={(v) => save({ position: v as MeshLayer['position'] })}
        />
        {(['faceCoverMm', 'edgeCoverMm'] as const).map((k) => (
          <OptionalNumberField
            key={k}
            label={t(`foundation.mesh.field.${k}`)}
            min={0}
            value={layer[k]}
            placeholder={t('foundation.unset')}
            testId={`mesh-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        <NumberField
          label={t('foundation.mesh.field.angleDeg')}
          min={-360}
          max={360}
          value={layer.angleDeg}
          testId="mesh-angle"
          onCommit={(angleDeg) => save({ angleDeg })}
        />
      </div>
      {(['allowRotate', 'allowCuts'] as const).map((k) => (
        <label key={k} className="foundation-check">
          <input
            type="checkbox"
            checked={layer[k]}
            data-testid={`mesh-${k}`}
            onChange={(e) => save({ [k]: e.target.checked })}
          />
          {t(`foundation.mesh.${k}`)}
        </label>
      ))}

      <h5>{t('foundation.mesh.lap')}</h5>
      <div className="heat-fields">
        <SelectField
          label={t('foundation.mesh.unit')}
          value={overlap?.unit ?? 'mesh'}
          testId="mesh-unit"
          options={[
            ['mesh', t('foundation.mesh.unitMesh')],
            ['mm', t('foundation.mesh.unitMm')],
          ]}
          // počet ok a mm jsou jiné hodnoty, přesah se zadá znovu
          onChange={(v) =>
            save({
              overlap: {
                unit: v as MeshOverlap['unit'],
                rule: overlap?.rule ?? 'edges',
                l: 0,
                w: 0,
              },
            })
          }
        />
        <SelectField
          label={t('foundation.mesh.rule')}
          value={overlap?.rule ?? 'edges'}
          testId="mesh-rule"
          options={[
            ['edges', t('foundation.mesh.ruleEdges')],
            ['wires', t('foundation.mesh.ruleWires')],
          ]}
          onChange={(v) => setLap({ rule: v as MeshOverlap['rule'] })}
        />
        {(['l', 'w'] as const).map((k) => {
          const unit = overlap?.unit ?? 'mesh';
          const lap = laps?.[k];
          return (
            <div key={k}>
              <OptionalNumberField
                label={t(`foundation.mesh.${k === 'l' ? 'lapL' : 'lapW'}.${unit}`)}
                min={0}
                integer={unit === 'mesh'}
                value={overlap?.[k] ?? null}
                placeholder={t('foundation.unset')}
                testId={`mesh-lap-${k}`}
                onCommit={(v) =>
                  v === null
                    ? save({ overlap: null })
                    : setLap(linked && unit === 'mesh' ? { l: v, w: v } : { [k]: v })
                }
              />
              {lap && (
                <small data-testid={`mesh-lap-${k}-mm`}>
                  {lap.wireMm === null
                    ? t('foundation.mesh.lapResult', { edge: fmt(lap.edgeMm) })
                    : t('foundation.mesh.lapWires', {
                        edge: fmt(lap.edgeMm),
                        wire: fmt(lap.wireMm),
                      })}
                </small>
              )}
            </div>
          );
        })}
      </div>
      {overlap?.unit !== 'mm' && (
        <label className="foundation-check">
          <input
            type="checkbox"
            checked={linked}
            data-testid="mesh-link"
            onChange={(e) => {
              setLinked(e.target.checked);
              if (e.target.checked && overlap && overlap.l !== overlap.w) setLap({ w: overlap.l });
            }}
          />
          {t('foundation.mesh.link')}
        </label>
      )}
      <LapSketch value={x} />
      {[
        ...x.tooBig.map((v) =>
          t(`foundation.mesh.tooBig.${v.side}`, { lap: fmt(v.lapMm), size: fmt(v.sizeMm) }),
        ),
        ...x.mismatch.map((v) =>
          t(`foundation.mesh.mismatch.${v.side}`, { v: fmt(Math.abs(v.restMm)) }),
        ),
      ].map((text) => (
        <p key={text} role="alert">
          {text}
        </p>
      ))}

      <details>
        <summary>{t('foundation.mesh.more')}</summary>
        <div className="heat-fields">
          {(['minCutMm', 'maxStack', 'jointShiftMm'] as const).map((k) => (
            <OptionalNumberField
              key={k}
              label={t(`foundation.mesh.field.${k}`)}
              min={k === 'maxStack' ? 2 : 1}
              integer={k === 'maxStack'}
              value={layer[k]}
              placeholder={t('foundation.unset')}
              testId={`mesh-${k}`}
              onCommit={(v) => save({ [k]: v })}
            />
          ))}
          <SelectField
            label={t('foundation.mesh.field.corner')}
            value={layer.corner === null ? '' : String(layer.corner)}
            options={[
              ['', t('foundation.mesh.cornerAuto')],
              ...([0, 1, 2, 3] as const).map((k): [string, string] => [
                String(k),
                t(`foundation.mesh.corner${k}`),
              ]),
            ]}
            onChange={(v) => save({ corner: v ? Number(v) : null })}
          />
        </div>
        <div className="foundation-picks">
          <Action
            small
            onClick={() => draw((points) => save({ exclusions: [...layer.exclusions, points] }))}
          >
            {t(tool ? 'foundation.draw.stop' : 'foundation.mesh.exclusion')}
          </Action>
          {!tool && !layer.extent && (
            <Action small onClick={() => draw((extent) => save({ extent }))}>
              {t('foundation.mesh.extent')}
            </Action>
          )}
          {!tool && (
            <Action
              small
              data-testid="mesh-joint-area-add"
              onClick={() =>
                draw((points) => save({ jointAreas: [...(layer.jointAreas ?? []), points] }))
              }
            >
              {t('foundation.mesh.jointArea')}
            </Action>
          )}
          {layer.extent && (
            <Action small onClick={() => save({ extent: null })}>
              {t('foundation.mesh.clearExtent')}
            </Action>
          )}
        </div>
        {tool && <p role="status">{t('foundation.mesh.drawing')}</p>}
        {layer.jointAreas && (
          <p>
            {t('foundation.mesh.jointAreas', { n: layer.jointAreas.length })}{' '}
            <Action small onClick={() => save({ jointAreas: [] })}>
              {t('foundation.mesh.clearJointAreas')}
            </Action>
          </p>
        )}
        {layer.exclusions.length > 0 && (
          <p>
            {t('foundation.mesh.exclusions', { n: layer.exclusions.length })}{' '}
            <Action small onClick={() => save({ exclusions: [] })}>
              {t('foundation.mesh.clearExclusions')}
            </Action>
          </p>
        )}
      </details>

      <p data-testid="mesh-area">
        {t('foundation.mesh.area', { slab: fmt(x.slabM2), area: fmt(x.areaM2) })}
      </p>
      {several && (
        <label className="foundation-check">
          <input
            type="checkbox"
            checked={view.both}
            onChange={(e) => setView({ ...view, both: e.target.checked })}
          />
          {t('foundation.mesh.both')}
        </label>
      )}
      <Details value={x} />
      <Laying value={x} view={view} setView={setView} />
      {sheet && x.check && !view.preview && <Result value={x} view={view} setView={setView} />}
      <Action
        small
        kind="danger"
        onClick={() => {
          setView({ ...NO_MESH_VIEW, both: view.both });
          dispatch(removeMeshLayer({ id: layer.id }));
        }}
      >
        {t('foundation.mesh.remove')}
      </Action>
    </fieldset>
  );
}

/** Napojení na sousední síť a prostupy, kterými síť prochází: detail zapisuje uživatel. */
function Details({ value: x }: { value: MeshLayerResult }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { layer, joins, openings } = x;
  const marks = useFoundationMarks();
  if (!joins.length && !openings.length) return null;
  return (
    <div data-testid="mesh-details">
      <h5>{t('foundation.mesh.details')}</h5>
      {joins.map((j) => (
        <div key={j.layerId}>
          <p {...(j.differs && !j.note && { role: 'alert' })}>
            {t(j.differs ? 'foundation.mesh.joinOther' : 'foundation.mesh.joinSame', {
              layer: marks.mesh(j.layerId),
              how: t(j.overlapM2 > 0 ? 'foundation.mesh.joinOverlap' : 'foundation.mesh.joinGap', {
                area: fmt(j.overlapM2),
                mm: fmt(j.gapMm, 0),
              }),
            })}
          </p>
          <TextField
            label={t('foundation.mesh.joinNote')}
            value={j.note ?? ''}
            testId="mesh-join-note"
            onCommit={(v) => {
              const note = v.trim();
              // zápis může být u druhé vrstvy, mění se tam, kde je
              const other = p.foundation!.meshes.find((m) => m.id === j.layerId)!;
              const there = other.joins?.some((k) => k.layerId === layer.id);
              const [at, to] = there ? [other, layer.id] : [layer, j.layerId];
              const rest = (at.joins ?? []).filter((k) => k.layerId !== to);
              dispatch(
                saveMeshLayer({
                  id: at.id,
                  joins: note ? [...rest, { layerId: to, note }] : rest,
                }),
              );
            }}
          />
        </div>
      ))}
      {openings.map((o) => (
        <p key={o.id} data-testid="mesh-opening">
          {t('foundation.mesh.opening', { name: o.name || t('foundation.feature.opening') })}
          {o.wires !== null && ` ${t('foundation.mesh.openingWires', { n: o.wires })}`}{' '}
          {o.note ?? t('foundation.mesh.openingNote')}
        </p>
      ))}
    </div>
  );
}

type Shown = Pick<Props, 'view' | 'setView'> & { value: MeshLayerResult };

/** Návrh pokládky: varianty se nejdřív ukážou v nákresu, uloží je až potvrzení. */
function Laying({ value: x, view, setView }: Shown) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [found, setFound] = useState<MeshProposal | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = useRef<(() => void) | null>(null);
  const { layer } = x;
  // jiné zadání: rozpočítaný i hotový návrh už neplatí
  useEffect(() => {
    setFound(null);
    return () => {
      cancel.current?.();
      cancel.current = null;
      setBusy(false);
    };
  }, [p.foundation, p.walls, p.wallNodes]);
  const locked = layer.pieces.filter((v) => v.locked).length;
  const chosen = found?.variants.find((v) => v.pieces === view.preview);
  const show = (preview: readonly MeshPlace[] | null) =>
    setView({ ...view, preview, piece: null, sheet: null, mark: null });
  if (x.missing.length)
    return (
      <p data-testid="mesh-missing">
        {t('foundation.mesh.needs', {
          list: x.missing.map((k) => t(`foundation.mesh.missing.${k}`)).join(', '),
        })}
      </p>
    );
  if (x.tooBig.length) return null;
  return (
    <>
      <div className="foundation-picks">
        <button
          type="button"
          className="primary"
          data-testid="mesh-propose"
          onClick={() => {
            if (busy) {
              cancel.current?.();
              setBusy(false);
              return;
            }
            setBusy(true);
            setFound(null);
            cancel.current = startMeshPlan(p, layer.id, (v) => {
              cancel.current = null;
              setBusy(false);
              setFound(v);
              show(v.variants[0]?.pieces ?? null);
            });
          }}
        >
          {t(busy ? 'foundation.mesh.cancel' : 'foundation.mesh.propose')}
        </button>
      </div>
      {busy && <p role="status">{t('foundation.mesh.computing')}</p>}
      {locked > 0 && <p className="hint">{t('foundation.mesh.keepsLocked', { n: locked })}</p>}
      {found && !found.variants.length && <p role="alert">{t('foundation.mesh.none')}</p>}
      {found && found.variants.length > 0 && (
        <div data-testid="mesh-variants">
          <ul className="foundation-runs">
            {found.variants.map((v) => (
              <li key={v.goal}>
                <button
                  type="button"
                  aria-pressed={v === chosen}
                  data-testid="mesh-variant"
                  onClick={() => show(v.pieces)}
                >
                  <b>{t(`foundation.mesh.goal.${v.goal}`)}</b>
                  <small>
                    {[
                      t('foundation.mesh.facts', {
                        sheets: v.check.sheets,
                        pieces: v.pieces.length,
                        cuts: v.cuts,
                        waste: fmt(v.check.wasteM2),
                      }),
                      v.check.stock > 0 && t('foundation.mesh.stockUsed', { n: v.check.stock }),
                      v.check.issues.length > 0 &&
                        t('foundation.mesh.state.issues', { n: v.check.issues.length }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          <p className="hint">
            {found.variants[0]!.check.sheets <= found.lowerBound
              ? t('foundation.mesh.proven')
              : t('foundation.mesh.best', { n: found.lowerBound })}
          </p>
          <details className="hint">
            <summary>{t('foundation.mesh.searchTitle')}</summary>
            {t('foundation.mesh.searchFacts', found.search)}
          </details>
          <div className="foundation-picks">
            <button
              type="button"
              className="primary"
              data-testid="mesh-use"
              disabled={!chosen}
              onClick={() => {
                // zamčené díly si nechají své ID
                const same = (v: MeshPlace) =>
                  layer.pieces.find((k) => k.locked && k.u === v.u && k.v === v.v && k.l === v.l);
                dispatch(
                  saveMeshLayer({
                    id: layer.id,
                    pieces: chosen!.pieces.map((v) => {
                      const old = v.locked && same(v);
                      return old ? { ...v, id: old.id } : v;
                    }),
                  }),
                );
                show(null);
              }}
            >
              {t('foundation.mesh.use')}
            </button>
            <Action
              onClick={() => {
                setFound(null);
                show(null);
              }}
            >
              {t('foundation.mesh.discard')}
            </Action>
          </div>
        </div>
      )}
    </>
  );
}

function Result({ value: x, view, setView }: Shown) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const { layer } = x;
  const sheet = x.sheet!;
  const check = x.check!;
  const numbers = [...new Map(layer.pieces.map((v) => [v.sheet, v.stock]))].sort(
    (a, b) => a[0] - b[0],
  );
  const text = (v: MeshIssue) => {
    const piece = 'piece' in v ? v.piece + 1 : 0;
    return t(`foundation.mesh.issue.${v.code}`, {
      piece,
      sheet: piece ? layer.pieces[piece - 1]?.sheet : '',
      size: fmt('sizeMm' in v ? v.sizeMm : 'mm' in v ? v.mm : 0, 0),
      area: fmt('areaM2' in v ? v.areaM2 : 0, 3),
      have: fmt('haveMm' in v ? v.haveMm : 0, 0),
      need: fmt('needMm' in v ? v.needMm : 0, 0),
      count: 'count' in v ? v.count : 0,
      pieces:
        'pieces' in v && v.pieces.length
          ? v.pieces.map((k) => k + 1).join(', ')
          : t('foundation.mesh.nearNone'),
    });
  };
  return (
    <div data-testid="mesh-result">
      <p>
        {t('foundation.mesh.result', {
          sheets: check.sheets,
          pieces: layer.pieces.length,
          cuts: cutsOf(x, layer.pieces),
          lap: fmt(check.lapM2),
          waste: fmt(check.wasteM2),
        })}{' '}
        {sheet.kgPerPiece !== null &&
          t('foundation.mesh.kg', { v: fmt(check.sheets * sheet.kgPerPiece, 1) })}
      </p>
      {x.done ? (
        <p data-testid="mesh-ok">{t('foundation.mesh.ok')}</p>
      ) : (
        <ul data-testid="mesh-issues">
          {check.issues.slice(0, 30).map((v, i) => (
            <li key={i}>
              {text(v)}{' '}
              <Action
                small
                onClick={() =>
                  setView({
                    ...view,
                    sheet: null,
                    mark: 'at' in v ? v.at : null,
                    piece: 'piece' in v ? v.piece : null,
                  })
                }
              >
                {t('foundation.mesh.show')}
              </Action>
            </li>
          ))}
        </ul>
      )}
      {check.notches.length > 0 && (
        <p>
          {t('foundation.mesh.notches', {
            list: check.notches.map((v) => `${v.piece + 1} (${fmt(v.areaM2)} m²)`).join(', '),
          })}
        </p>
      )}
      {view.piece !== null && layer.pieces[view.piece] && (
        <Piece key={view.piece} value={x} view={view} setView={setView} />
      )}
      <div className="foundation-picks">
        <Action
          small
          onClick={() => {
            const box = x.shapes[0]!;
            const next = Math.max(0, ...layer.pieces.map((v) => v.sheet)) + 1;
            dispatch(
              saveMeshLayer({
                id: layer.id,
                pieces: [
                  ...layer.pieces,
                  {
                    sheet: next,
                    stock: null,
                    sx: 0,
                    sy: 0,
                    l: sheet.lengthMm,
                    w: sheet.widthMm,
                    u: Math.min(...box.map((v) => v.x)),
                    v: Math.min(...box.map((v) => v.y)),
                    rotated: false,
                    locked: true,
                  },
                ],
              }),
            );
            setView({ ...view, piece: layer.pieces.length, sheet: null });
          }}
        >
          {t('foundation.mesh.addPiece')}
        </Action>
        <Action
          small
          kind="danger"
          onClick={() => {
            setView({ ...view, piece: null, sheet: null, mark: null });
            dispatch(saveMeshLayer({ id: layer.id, pieces: [] }));
          }}
        >
          {t('foundation.mesh.clear')}
        </Action>
      </div>
      <Disclosure
        reveal={view.sheet !== null}
        testId="mesh-cut-plan"
        summary={t('foundation.mesh.cutPlan')}
      >
        <div className="mesh-cuts">
          {numbers.map(([n, stock]) => {
            const size = stock === null ? sheet : (sheet.stock[stock] ?? sheet);
            const k = 120 / Math.max(size.lengthMm, size.widthMm);
            return (
              <button
                key={n}
                type="button"
                aria-pressed={view.sheet === n}
                data-testid="mesh-cut-sheet"
                onClick={() =>
                  setView({
                    ...view,
                    piece: null,
                    mark: null,
                    sheet: view.sheet === n ? null : n,
                  })
                }
              >
                <svg
                  viewBox={`-1 -1 ${size.lengthMm * k + 2} ${size.widthMm * k + 2}`}
                  aria-hidden="true"
                >
                  <rect
                    width={size.lengthMm * k}
                    height={size.widthMm * k}
                    fill="#eef2f5"
                    stroke="#7e93a1"
                  />
                  {layer.pieces.map(
                    (v, i) =>
                      v.sheet === n && (
                        <g key={v.id}>
                          <rect
                            x={v.sx * k}
                            y={v.sy * k}
                            width={v.l * k}
                            height={v.w * k}
                            fill={sheetColor(n)}
                            fillOpacity=".25"
                            stroke={sheetColor(n)}
                          />
                          <text
                            x={(v.sx + v.l / 2) * k}
                            y={(v.sy + v.w / 2) * k + 4}
                            textAnchor="middle"
                            fontSize="11"
                          >
                            {i + 1}
                          </text>
                        </g>
                      ),
                  )}
                </svg>
                <span>
                  {t(stock === null ? 'foundation.mesh.sheetNo' : 'foundation.mesh.stockNo', {
                    n,
                  })}
                  {layer.pieces.map((v, i) => {
                    if (v.sheet !== n) return null;
                    const notch = check.notches.find((c) => c.piece === i);
                    return (
                      <small key={v.id}>
                        {i + 1}: {fmt(v.l, 0)} × {fmt(v.w, 0)}
                        {notch && ` · ${t('foundation.mesh.notch', { v: fmt(notch.areaM2) })}`}
                      </small>
                    );
                  })}
                </span>
              </button>
            );
          })}
        </div>
      </Disclosure>
    </div>
  );
}

/** Ruční úprava dílu ho zároveň zamkne, aby ho další návrh nepřepsal. */
function Piece({ value: x, view, setView }: Shown) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [by, setBy] = useState({ u: '', v: '' });
  const { layer } = x;
  const index = view.piece!;
  const piece = layer.pieces[index]!;
  const size = piece.stock === null ? x.sheet! : (x.sheet!.stock[piece.stock] ?? x.sheet!);
  const save = (c: Partial<MeshPlace>) =>
    dispatch(
      saveMeshLayer({
        id: layer.id,
        pieces: layer.pieces.map((v, i) => (i === index ? { ...v, locked: true, ...c } : v)),
      }),
    );
  const [du, dv] = [toNumber(by.u || '0'), toNumber(by.v || '0')];
  return (
    <fieldset data-testid="mesh-piece-form">
      <legend>{t('foundation.mesh.piece', { n: index + 1 })}</legend>
      <p>
        {t('foundation.mesh.pieceSize', {
          l: fmt(piece.l),
          w: fmt(piece.w),
          sheet: piece.sheet,
        })}
      </p>
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!Number.isFinite(du + dv) || (!du && !dv)) return;
          save({ u: piece.u + du, v: piece.v + dv });
          setBy({ u: '', v: '' });
        }}
      >
        {(['u', 'v'] as const).map((k) => (
          <label key={k}>
            {t(k === 'u' ? 'foundation.mesh.moveU' : 'foundation.mesh.moveV')}
            <input
              inputMode="decimal"
              value={by[k]}
              data-testid={`mesh-move-${k}`}
              onChange={(e) => setBy({ ...by, [k]: e.target.value })}
            />
          </label>
        ))}
        <button data-testid="mesh-move">{t('foundation.mesh.move')}</button>
      </form>
      <div className="heat-fields">
        <NumberField
          label={t('foundation.mesh.cutL')}
          min={1}
          max={size.lengthMm - piece.sx}
          value={piece.l}
          testId="mesh-piece-l"
          onCommit={(l) => save({ l })}
        />
        <NumberField
          label={t('foundation.mesh.cutW')}
          min={1}
          max={size.widthMm - piece.sy}
          value={piece.w}
          testId="mesh-piece-w"
          onCommit={(w) => save({ w })}
        />
      </div>
      <label className="foundation-check">
        <input
          type="checkbox"
          checked={piece.locked}
          data-testid="mesh-lock"
          onChange={(e) => save({ locked: e.target.checked })}
        />
        {t('foundation.mesh.locked')}
      </label>
      <div className="foundation-picks">
        {layer.allowRotate && (
          <Action small onClick={() => save({ rotated: !piece.rotated })}>
            {t('foundation.mesh.turn')}
          </Action>
        )}
        <Action
          small
          kind="danger"
          onClick={() => {
            setView({ ...view, piece: null });
            dispatch(
              saveMeshLayer({
                id: layer.id,
                pieces: layer.pieces.filter((_, i) => i !== index),
              }),
            );
          }}
        >
          {t('foundation.mesh.removePiece')}
        </Action>
      </div>
    </fieldset>
  );
}
