import {
  type FloorPlacement,
  type Foundation,
  type FoundationFeature,
  type FoundationFeatureKind,
  type FoundationShape,
  FOUNDATION_FEATURE_KINDS,
  type Id,
  type Point,
  removeFoundationFeature,
  saveFoundationFeature,
  setFoundation,
} from '@ed/core';
import {
  type FoundationPlan,
  closeFoundationOutline,
  distance,
  foundationTakeoff,
  moveFoundationSide,
  outlineDiagonals,
  outlineGaps,
} from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { Disclosure } from './FoundationRuns';
import { NumberField, SelectField, TextField } from './fields';
import { worldToLocal } from './view';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Umístění bodu nebo kreslení obrysu v plánu; body přijdou v souřadnicích podlaží. */
export interface SlabTool {
  kind: 'point' | 'polygon';
  /** Co se kreslí; podle toho se zvýrazní tlačítko. */
  what: 'outline' | 'feature' | 'place';
  /** Seznam míst, do kterého se kreslí. */
  list?: string;
  onDone: (points: Point[]) => void;
}
export interface SlabView {
  plan: FoundationPlan;
  tool: SlabTool | null;
  setTool: (v: SlabTool | null) => void;
  feature: Id | null;
  setFeature: (v: Id | null) => void;
  side: number | null;
  setSide: (v: number | null) => void;
  placement: FloorPlacement;
}

/** Obrys desky, jeho strany a tvary v desce. */
export function FoundationSlab({ view }: { view: SlabView }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const f = p.foundation;
  if (!f?.slab && !f?.layers.length) return null;
  const takeoff = foundationTakeoff(p);
  const { outline } = f;
  const kind = outline?.kind ?? 'walls';
  const own = outline?.kind === 'own' ? outline.polygons : [];
  const { tool, setTool, plan } = view;
  const draw = (keep: Point[][]) =>
    setTool({
      kind: 'polygon',
      what: 'outline',
      onDone: (points) =>
        dispatch(setFoundation({ outline: { kind: 'own', polygons: [...keep, points] } })),
    });
  return (
    <>
      <h4>{t('foundation.outline.title')}</h4>
      <SelectField
        label={t('foundation.outline.source')}
        value={kind}
        testId="slab-outline"
        options={(['walls', 'strips', 'own'] as const).map((k) => [
          k,
          t(`foundation.outline.${k}`),
        ])}
        onChange={(v) => {
          view.setSide(null);
          if (v !== 'own')
            dispatch(setFoundation({ outline: v === 'strips' ? { kind: 'strips' } : null }));
          else if (!takeoff.polygons.length) draw([]);
          // převezme se tvar i s přesahy, dál se mění jen vlastní obrys
          else
            dispatch(
              setFoundation({
                outline: { kind: 'own', polygons: takeoff.polygons },
                ...(f.slab && { slab: { ...f.slab, overhangMm: 0, overhangs: [] } }),
              }),
            );
        }}
      />
      <div className="foundation-picks">
        <Action
          small
          aria-pressed={tool?.what === 'outline'}
          data-testid="slab-draw"
          onClick={() => (tool ? setTool(null) : draw(own))}
        >
          {t(tool?.what === 'outline' ? 'foundation.draw.stop' : 'foundation.outline.draw')}
        </Action>
      </div>
      {tool?.what === 'outline' && <p role="status">{t('foundation.outline.drawing')}</p>}
      <Gaps />
      {takeoff.polygons.length > 0 && (
        <p data-testid="slab-diagonals">
          {t('foundation.outline.diagonals', {
            list: takeoff.polygons
              .flatMap(outlineDiagonals)
              .map((x) => `${fmt(x.mm / 1000, 3)} m`)
              .join(', '),
          })}
        </p>
      )}
      {takeoff.sides.length > 0 && <Sides view={view} own={own} slab={f.slab} />}
      <h4>{t('foundation.feature.title')}</h4>
      {f.features.map((x) => (
        <Feature key={x.id} value={x} view={view} slab={f.slab} hasLayers={f.layers.length > 0} />
      ))}
      <NewFeature view={view} hasSlab={!!f.slab} />
      {plan.crossings.length > 0 && (
        <details data-testid="slab-crossings">
          <summary>{t('foundation.feature.crossings', { n: plan.crossings.length })}</summary>
          <p className="hint">{t('foundation.feature.crossingsHint')}</p>
          <ul>
            {plan.crossings.map((x) => (
              <li key={x.edgeId}>
                {x.label} ·{' '}
                {x.diameterMm ? `${fmt(x.diameterMm)} mm` : t('foundation.feature.noDiameter')}{' '}
                {x.diameterMm !== null && (
                  <Action
                    small
                    onClick={() =>
                      dispatch(
                        saveFoundationFeature({
                          kind: 'opening',
                          name: x.label,
                          shape: {
                            kind: 'circle',
                            ...worldToLocal(x, view.placement),
                            diameterMm: x.diameterMm!,
                          },
                        }),
                      )
                    }
                  >
                    {t('foundation.feature.take')}
                  </Action>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** Neuzavřený půdorys: kolik konců je volných a nabídka spojení. */
function Gaps() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { ends, gaps } = outlineGaps(p);
  if (!ends.length) return null;
  return (
    <div data-testid="slab-gaps">
      <p role="status">
        {t('foundation.outline.ends', { n: ends.length })}
        {gaps.length > 0 &&
          ' ' +
            t('foundation.outline.gaps', {
              list: gaps.map((x) => `${fmt(x.mm / 1000, 3)} m`).join(', '),
            })}
      </p>
      {gaps.length > 0 && (
        <Action small data-testid="slab-close" onClick={() => dispatch(closeFoundationOutline({}))}>
          {t('foundation.outline.close')}
        </Action>
      )}
    </div>
  );
}

function Sides({ view, own, slab }: { view: SlabView; own: Point[][]; slab: Foundation['slab'] }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { sides } = foundationTakeoff(p);
  const [by, setBy] = useState('');
  const selected = view.side === null ? undefined : sides[view.side];
  const mm = toNumber(by || 'x');
  return (
    <Disclosure
      reveal={!!selected}
      testId="slab-sides"
      summary={t('foundation.outline.sides', { n: sides.length })}
    >
      <ul className="foundation-runs">
        {sides.map((s, i) => (
          <li key={i}>
            <button
              type="button"
              aria-pressed={i === view.side}
              data-testid="slab-side"
              onClick={() => view.setSide(i === view.side ? null : i)}
            >
              <b>
                {i + 1}. {fmt(distance(s.a, s.b) / 1000, 3)} m
              </b>
              <small>{t('foundation.outline.overhang', { v: fmt(s.overhangMm) })}</small>
            </button>
          </li>
        ))}
      </ul>
      {selected && slab && selected.wallId && (
        <NumberField
          label={t('foundation.outline.sideOverhang')}
          min={-2000}
          value={selected.overhangMm}
          testId="slab-side-overhang"
          onCommit={(overhangMm) => {
            const { wallId } = selected;
            const rest = (slab.overhangs ?? []).filter((x) => x.wallId !== wallId);
            dispatch(
              setFoundation({
                slab: {
                  ...slab,
                  overhangs:
                    overhangMm === slab.overhangMm
                      ? rest
                      : [...rest, { wallId: wallId!, overhangMm }],
                },
              }),
            );
          }}
        />
      )}
      {selected && own.length > 0 && (
        <>
          <form
            className="foundation-split"
            onSubmit={(e) => {
              e.preventDefault();
              if (mm && dispatch(moveFoundationSide({ side: view.side!, byMm: mm }))) setBy('');
            }}
          >
            <label>
              {t('foundation.outline.moveBy')}
              <input
                inputMode="decimal"
                value={by}
                data-testid="slab-side-by"
                onChange={(e) => setBy(e.target.value)}
              />
            </label>
            <button disabled={!mm} data-testid="slab-side-move">
              {t('foundation.outline.move')}
            </button>
          </form>
          <Action
            small
            kind="danger"
            onClick={() => {
              const polygons = own.filter((_, i) => i !== selected.polygon);
              view.setSide(null);
              dispatch(
                setFoundation({ outline: polygons.length ? { kind: 'own', polygons } : null }),
              );
            }}
          >
            {t('foundation.outline.remove')}
          </Action>
        </>
      )}
    </Disclosure>
  );
}

type ShapeKind = FoundationShape['kind'];
const SHAPE_FIELDS = {
  rect: ['widthMm', 'lengthMm'],
  circle: ['diameterMm'],
  polygon: [],
} as const;

function NewFeature({ view, hasSlab }: { view: SlabView; hasSlab: boolean }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [kind, setKind] = useState<FoundationFeatureKind>('opening');
  const [shape, setShape] = useState<ShapeKind>('rect');
  const [d, set] = useState<Record<string, string>>({});
  const kinds = hasSlab ? FOUNDATION_FEATURE_KINDS : (['opening'] as const);
  const what = kinds.some((k) => k === kind) ? kind : 'opening';
  const number = (k: string) => toNumber(d[k]?.trim() || 'x');
  const fields: string[] = [...SHAPE_FIELDS[shape], ...(what === 'opening' ? [] : ['depthMm'])];
  const ready = fields.every((k) => number(k) > 0);
  const { tool, setTool } = view;
  const active = tool?.what === 'feature';
  const place = (points: Point[]) => {
    const [at] = points;
    dispatch(
      saveFoundationFeature({
        kind: what,
        name: d['name']?.trim() ?? '',
        depthMm: what === 'opening' ? null : number('depthMm'),
        shape:
          shape === 'polygon'
            ? { kind: 'polygon', points }
            : shape === 'circle'
              ? { kind: 'circle', ...at!, diameterMm: number('diameterMm') }
              : {
                  kind: 'rect',
                  ...at!,
                  widthMm: number('widthMm'),
                  lengthMm: number('lengthMm'),
                  rotationDeg: 0,
                },
      }),
    );
    set({});
  };
  return (
    <form
      className="heat-fields"
      data-testid="feature-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (active) setTool(null);
        else if (ready)
          setTool({
            kind: shape === 'polygon' ? 'polygon' : 'point',
            what: 'feature',
            onDone: place,
          });
      }}
    >
      <SelectField
        label={t('foundation.feature.kind')}
        value={what}
        testId="feature-kind"
        options={kinds.map((k) => [k, t(`foundation.feature.${k}`)])}
        onChange={(v) => {
          setTool(null);
          setKind(v as FoundationFeatureKind);
        }}
      />
      <SelectField
        label={t('foundation.feature.shape')}
        value={shape}
        testId="feature-shape"
        options={(['rect', 'circle', 'polygon'] as const).map((k) => [
          k,
          t(`foundation.feature.${k}`),
        ])}
        onChange={(v) => {
          setTool(null);
          setShape(v as ShapeKind);
        }}
      />
      {['name', ...fields].map((k) => (
        <label key={k}>
          {t(k === 'depthMm' ? `foundation.feature.depth.${what}` : `foundation.feature.${k}`)}
          <input
            {...(k !== 'name' && { inputMode: 'decimal' as const })}
            value={d[k] ?? ''}
            data-testid={`feature-new-${k}`}
            onChange={(e) => {
              setTool(null);
              set({ ...d, [k]: e.target.value });
            }}
          />
        </label>
      ))}
      <button disabled={!ready} aria-pressed={active} data-testid="feature-place">
        {t(active ? 'foundation.draw.stop' : 'foundation.feature.place')}
      </button>
      {active && (
        <p role="status" className="foundation-wide">
          {t(shape === 'polygon' ? 'foundation.outline.drawing' : 'foundation.feature.placing')}
        </p>
      )}
    </form>
  );
}

function Feature({
  value: x,
  view,
  slab,
  hasLayers,
}: {
  value: FoundationFeature;
  view: SlabView;
  slab: Foundation['slab'];
  hasLayers: boolean;
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const hasMesh = useProjectStore((s) => !!s.project.foundation?.meshes.length);
  const { shape, id } = x;
  const save = (c: Partial<Omit<FoundationFeature, 'id'>>) =>
    dispatch(saveFoundationFeature({ id, ...c }));
  const current = view.feature === id;
  const reshape = (c: object) => save({ shape: { ...shape, ...c } as FoundationShape });
  const numbers: string[] =
    shape.kind === 'polygon'
      ? []
      : [...SHAPE_FIELDS[shape.kind], 'x', 'y', ...(shape.kind === 'rect' ? ['rotationDeg'] : [])];
  const effects = [
    ...(hasLayers ? (['cutsLayers'] as const) : []),
    ...(slab?.mesh || hasMesh ? (['cutsMesh'] as const) : []),
  ];
  return (
    <fieldset data-testid="slab-feature" data-current={current}>
      <legend>{x.name || t(`foundation.feature.${x.kind}`)}</legend>
      <button
        type="button"
        className="foundation-head"
        aria-expanded={current}
        onClick={() => view.setFeature(current ? null : id)}
      >
        {t(`foundation.feature.${x.kind}`)} · {t(`foundation.feature.${shape.kind}`)}
        {shape.kind === 'rect' && ` ${fmt(shape.widthMm)} × ${fmt(shape.lengthMm)} mm`}
        {shape.kind === 'circle' && ` ⌀ ${fmt(shape.diameterMm)} mm`}
        {x.depthMm !== null && ` · ${fmt(x.depthMm)} mm`}
      </button>
      {current && (
        <div className="heat-fields">
          <TextField
            label={t('foundation.feature.name')}
            value={x.name}
            onCommit={(v) => save({ name: v.trim() })}
          />
          {x.depthMm !== null && (
            <NumberField
              label={t(`foundation.feature.depth.${x.kind}`)}
              min={1}
              value={x.depthMm}
              testId="feature-depth"
              onCommit={(depthMm) => save({ depthMm })}
            />
          )}
          {slab && (x.kind === 'thickening' || x.kind === 'raise') && (
            <NumberField
              label={t('foundation.feature.total')}
              min={slab.thicknessMm + 1}
              value={slab.thicknessMm + x.depthMm!}
              testId="feature-total"
              onCommit={(v) => save({ depthMm: v - slab.thicknessMm })}
            />
          )}
          {numbers.map((k) => (
            <NumberField
              key={k}
              label={t(`foundation.feature.${k}`)}
              min={k === 'x' || k === 'y' ? -1e6 : k === 'rotationDeg' ? -360 : 1}
              value={Math.round((shape as unknown as Record<string, number>)[k]! * 10) / 10}
              testId={`feature-${k}`}
              onCommit={(v) => reshape({ [k]: v })}
            />
          ))}
          {x.kind === 'opening' && x.cutsMesh === false && (
            <TextField
              label={t('foundation.feature.meshDetail')}
              value={x.meshDetail ?? ''}
              testId="feature-meshDetail"
              onCommit={(v) => save({ meshDetail: v.trim() })}
            />
          )}
          {x.kind === 'opening' &&
            effects.map((k) => (
              <SelectField
                key={k}
                label={t(`foundation.feature.${k}`)}
                value={String(x[k])}
                testId={`feature-${k}`}
                options={['null', 'true', 'false'].map((v) => [
                  v,
                  t(`foundation.feature.cut.${v}`),
                ])}
                onChange={(v) => save({ [k]: v === 'null' ? null : v === 'true' })}
              />
            ))}
          <Action
            small
            kind="danger"
            data-testid="feature-remove"
            onClick={() => {
              view.setFeature(null);
              dispatch(removeFoundationFeature({ id }));
            }}
          >
            {t('foundation.feature.remove')}
          </Action>
        </div>
      )}
    </fieldset>
  );
}
