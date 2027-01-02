import {
  type Foundation,
  type FoundationBlocks,
  type FoundationFeature,
  type FoundationStrip,
  type Id,
  type Point,
  type WallType,
  adoptLostWall,
  cleanFoundationStrip,
  removeFoundationSegment,
  removeFoundationStrip,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import type { FoundationPart } from '@ed/electrical';
import {
  type FoundationGap,
  type FoundationIssue,
  type StripTakeoff,
  distance,
  floorWalls,
  foundationGaps,
  foundationMeshes,
  foundationRebar,
  foundationTakeoff,
  lowestFloorId,
} from '@ed/geometry';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { runFunction } from '../functions';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { EditTable } from './EditTable';
import { FoundationReport } from './FoundationReport';
import { FoundationOrders, LayerSupply } from './FoundationOrders';
import { FoundationSlab, type SlabView } from './FoundationSlab';
import { FoundationExcavation, LayerPlaces, RefineStrip } from './FoundationDig';
import { BottomField, FormworkFields, FoundationRuns } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';
import './foundation.css';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const BEARING: WallType[] = ['exterior', 'loadBearing'];
/** Skupiny stěn, které jde pasu přiřadit najednou. */
const PICKS = ['exterior', 'loadBearing', 'both'] as const;
type Pick = (typeof PICKS)[number];

/** Políčko, kam se nezadaný údaj píše. */
const gapInput = (part: string, field: FoundationGap['field']) =>
  ({
    concrete: part === 'slab' ? 'slab-concrete' : 'strip-concrete',
    rebarKgPerM: 'strip-rebar',
    concreteM3: 'strip-block-concrete',
    groundMm: 'foundation-ground',
    mesh: 'slab-mesh',
    slope: 'dig-sloped',
    blockRules: '',
    blockIssues: '',
    blockFill: '',
    rebar: '',
  })[field];

/** Základové pasy, deska a vrstvy pod ní, výkop a výkaz materiálu. */
interface Draft {
  draft: Id[] | null;
  setDraft: (walls: Id[] | null) => void;
  drawing: FoundationDrawing | null;
  setDrawing: (v: FoundationDrawing | null) => void;
}
/** Kreslené osy: pro nový pas se sbírají, k existujícímu pasu `stripId` se ukládají hned. */
export interface FoundationDrawing {
  stripId: Id | null;
  axes: { floorId: Id; a: Point; b: Point }[];
  /** false = nakresleno, čeká se na uložení. */
  active: boolean;
}
export function FoundationPanel({
  part,
  selected,
  run,
  onRun,
  onClose,
  onShow,
  onPanel,
  slab: slabView,
  ...drawn
}: Draft & {
  slab: SlabView;
  part: string;
  selected: Id | null;
  /** Vybraný úsek pasu. */
  run: Id | null;
  onRun: (stripId: Id, run: Id | null) => void;
  onClose: () => void;
  /** Ukáže část výkazu ve výkresu. */
  onShow: (part: FoundationPart) => void;
  /** Otevře záložku, kde se chybějící údaj zadává. */
  onPanel: (panel: 'blocks' | 'rebar') => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!selected || part !== 'strips') return;
    panel.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, part]);
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const floorId = lowestFloorId(p);
  const f = p.foundation;
  const takeoff = foundationTakeoff(p);
  const walls = useMemo(
    () =>
      floorId
        ? floorWalls(p, floorId)
            .map((a) => ({ ...p.walls[a.id]!, lengthMm: distance(a.a, a.b) }))
            .sort(
              (a, b) =>
                Number(!BEARING.includes(a.type)) - Number(!BEARING.includes(b.type)) ||
                a.type.localeCompare(b.type) ||
                b.lengthMm - a.lengthMm,
            )
        : [],
    [p, floorId],
  );
  const picked = (pick: Pick) =>
    walls
      .filter((w) => (pick === 'both' ? BEARING.includes(w.type) : w.type === pick))
      .map((w) => w.id);
  const picks = PICKS.map((k): [Pick, string] => [
    k,
    t(`foundation.pick.${k}`, { n: picked(k).length }),
  ]);
  const featureName = (x: FoundationFeature | undefined) =>
    x ? x.name || t(`foundation.feature.${x.kind}`) : '';
  const skipped = (f?.skippedWallIds ?? []).filter((id) => p.walls[id]);
  const names = new Map(f?.strips.map((s) => [s.id, s.name]));
  const issueText = (x: FoundationIssue) =>
    t(`foundation.issue.${x.code}`, {
      name: x.stripId ? names.get(x.stripId) : '',
      n: x.wallIds?.length ?? 0,
      volume: fmt(x.volumeM3 ?? 0, 3),
      other: x.otherId ? names.get(x.otherId) : t('foundation.slab').toLocaleLowerCase('cs'),
      floor: floorId ? p.floors[floorId]!.name : '',
      feature: featureName(f?.features.find((v) => v.id === x.featureId)),
      area: fmt(x.areaM2 ?? 0),
      layer: x.layer === undefined ? '' : (f?.layers[x.layer]?.name ?? ''),
    });
  const fix = (x: FoundationIssue) => {
    const { featureId } = x;
    if (featureId && part === 'slab')
      return (
        <Action small onClick={() => slabView.setFeature(featureId)}>
          {t('foundation.fix.feature')}
        </Action>
      );
    const { stripId, runId, wallIds = [] } = x;
    if (x.code === 'lostWall' && stripId)
      return (
        <>
          {wallIds.map((wallId, i) => {
            const kept = f?.lostWalls?.some((v) => v.wallId === wallId);
            // nová stěna, pod kterou zatím žádný pas není
            const free =
              takeoff.issues
                .find((v) => v.code === 'uncovered')
                ?.wallIds?.filter((id) => !wallIds.includes(id)) ?? [];
            return (
              <span key={wallId} className="foundation-picks">
                {wallIds.length > 1 && `${i + 1}.`}
                {kept && (
                  <Action
                    small
                    data-testid="lost-wall-adopt"
                    onClick={() => dispatch(adoptLostWall({ id: stripId, wallId }))}
                  >
                    {t('foundation.fix.adopt')}
                  </Action>
                )}
                {free.length > 0 && (
                  <SelectField
                    label={t('foundation.fix.rebind')}
                    value=""
                    testId="lost-wall-rebind"
                    options={[
                      ['', t('foundation.fix.choose')],
                      ...free.map((id): [string, string] => {
                        const w = walls.find((v) => v.id === id)!;
                        return [id, `${t(`wallType.${w.type}`)} · ${fmt(w.lengthMm / 1000)} m`];
                      }),
                    ]}
                    onChange={(v) =>
                      v && dispatch(adoptLostWall({ id: stripId, wallId, toWallId: v as Id }))
                    }
                  />
                )}
              </span>
            );
          })}
          <Action small onClick={() => dispatch(cleanFoundationStrip({ id: stripId }))}>
            {t('foundation.fix.lostWall')}
          </Action>
        </>
      );
    if (x.code === 'uncovered')
      return (
        <Action
          small
          data-testid="foundation-skip"
          onClick={() => dispatch(setFoundation({ skippedWallIds: [...skipped, ...wallIds] }))}
        >
          {t('foundation.fix.uncovered')}
        </Action>
      );
    // úsek mimo stěnu nemá tvar, vybrat jde jen pas
    if (stripId && runId && part === 'strips')
      return (
        <Action
          small
          onClick={() =>
            x.code === 'zeroLength'
              ? dispatch(removeFoundationSegment({ stripId, id: runId }))
              : onRun(stripId, runId)
          }
        >
          {t(x.code === 'zeroLength' ? 'foundation.runs.remove' : 'foundation.fix.show')}
        </Action>
      );
    return null;
  };
  // údaje téhož pasu na jednom řádku
  const gaps = new Map<Id | null, FoundationGap['field'][]>();
  for (const g of foundationGaps(p)) {
    if (g.part !== part) continue;
    const key = g.stripId ?? null;
    gaps.set(key, [...(gaps.get(key) ?? []), g.field]);
  }
  const toGap = (stripId: Id | null, field: FoundationGap['field']) => {
    if (field === 'rebar') return onPanel('rebar');
    if (field === 'blockRules' || field === 'blockIssues' || field === 'blockFill')
      return onPanel('blocks');
    if (stripId) onRun(stripId, null);
    // pole vybraného pasu existuje až po vykreslení výběru
    requestAnimationFrame(() => {
      const scope = stripId
        ? panel.current?.querySelector('[data-testid="foundation-strip"][data-current="true"]')
        : panel.current;
      const box = scope?.querySelector<HTMLElement>(`[data-testid="${gapInput(part, field)}"]`);
      box?.closest('details')?.setAttribute('open', '');
      box?.scrollIntoView({ block: 'center' });
      box?.focus({ preventScroll: true });
    });
  };
  const slab = f?.slab ?? null;
  const setSlab = (c: Partial<NonNullable<Foundation['slab']>>) =>
    slab && dispatch(setFoundation({ slab: { ...slab, ...c } }));

  return (
    <section className="services foundation" ref={panel}>
      <div hidden={part !== 'strips' && part !== 'slab' && part !== 'layers'}>
        <p className="hint">{t('foundation.hint')}</p>
        {takeoff.issues.length > 0 && (
          <ul data-testid="foundation-issues">
            {takeoff.issues.map((x, i) => (
              <li key={i}>
                {issueText(x)} {fix(x)}
              </li>
            ))}
          </ul>
        )}
        {gaps.size > 0 && (
          <div data-testid="foundation-gaps">
            <b>{t('foundation.gaps')}</b>
            <ul>
              {[...gaps].map(([id, fields]) => (
                <li key={id}>
                  {id && `${names.get(id)}: `}
                  {fields.map((x, i) => (
                    <Fragment key={x}>
                      {i > 0 && ', '}
                      <button type="button" className="base-gap" onClick={() => toGap(id, x)}>
                        {t(`foundation.gapField.${x}`)}
                      </button>
                    </Fragment>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div hidden={part !== 'strips'}>
        <h4>{t('foundation.strips')}</h4>
        {!walls.length && <p>{t('foundation.noWalls')}</p>}
        {takeoff.strips.map((x) => (
          <Strip
            current={x.strip.id === selected}
            key={x.strip.id}
            takeoff={x}
            walls={walls}
            picks={picks}
            picked={picked}
            run={x.strip.id === selected ? run : null}
            onRun={(id) => onRun(x.strip.id, id)}
            {...drawn}
          />
        ))}
        {floorId && <NewStrip empty={!walls.length} picks={picks} picked={picked} {...drawn} />}
        {skipped.length > 0 && (
          <p>
            {t('foundation.fix.skipped', { n: skipped.length })}{' '}
            <Action
              small
              data-testid="foundation-unskip"
              onClick={() => dispatch(setFoundation({ skippedWallIds: [] }))}
            >
              {t('foundation.fix.unskip')}
            </Action>
          </p>
        )}
      </div>
      <div hidden={part !== 'slab'}>
        <h4>{t('foundation.slab')}</h4>
        <div className="heat-fields" data-testid="foundation-slab">
          <OptionalNumberField
            label={t('foundation.field.thicknessMm')}
            min={1}
            value={slab?.thicknessMm ?? null}
            placeholder={t('foundation.noSlab')}
            testId="slab-thickness"
            onCommit={(v) =>
              dispatch(
                setFoundation({
                  slab: v
                    ? {
                        overhangMm: 0,
                        concrete: '',
                        mesh: '',
                        meshLayers: 1,
                        ...slab,
                        thicknessMm: v,
                      }
                    : null,
                }),
              )
            }
          />
          {slab && (
            <>
              <NumberField
                label={t('foundation.field.overhangMm')}
                min={-2000}
                value={slab.overhangMm}
                testId="slab-overhang"
                onCommit={(overhangMm) => setSlab({ overhangMm })}
              />
              <TextField
                label={t('foundation.field.concrete')}
                value={slab.concrete}
                testId="slab-concrete"
                onCommit={(v) => setSlab({ concrete: v.trim() })}
              />
              {!f?.meshes.length && (
                <TextField
                  label={t('foundation.field.mesh')}
                  value={slab.mesh}
                  testId="slab-mesh"
                  onCommit={(v) => setSlab({ mesh: v.trim() })}
                />
              )}
              {slab.mesh && !f?.meshes.length && (
                <NumberField
                  label={t('foundation.field.meshLayers')}
                  integer
                  min={1}
                  max={4}
                  value={slab.meshLayers}
                  testId="slab-mesh-layers"
                  onCommit={(meshLayers) => setSlab({ meshLayers })}
                />
              )}
            </>
          )}
        </div>
        {takeoff.slab && (
          <p data-testid="foundation-slab-result">
            {t('foundation.slabResult', {
              area: fmt(takeoff.slab.areaM2),
              concrete: fmt(takeoff.slab.concreteM3),
            })}
          </p>
        )}
        <FoundationSlab view={slabView} />
      </div>
      <div hidden={part !== 'layers'}>
        <h4>{t('foundation.layers')}</h4>
        <EditTable<Foundation['layers'][number]>
          testId="foundation-layers"
          columns={[
            { key: 'name', label: t('foundation.field.layer'), text: true },
            { key: 'thicknessMm', label: t('foundation.field.thicknessMm') },
          ]}
          rows={f?.layers ?? []}
          addLabel={t('foundation.addLayer')}
          onChange={(layers) => dispatch(setFoundation({ layers }))}
        />
        {takeoff.layers.map((l, i) => (
          <div key={i} className="base-volume" data-testid="layer-volume">
            <b>
              {l.name} · {fmt(l.volumeM3, 3)} m³
            </b>
            <p>
              {[
                t('foundation.layer.gross', { v: fmt(l.grossM3, 3) }),
                ...(['strips', 'slab', 'openings'] as const).flatMap((k) =>
                  l.displaced[k] > 0
                    ? [t(`foundation.layer.${k}`, { v: fmt(l.displaced[k], 3) })]
                    : [],
                ),
              ].join(' − ')}
            </p>
            <small>
              Od {fmt(l.z1)} do {fmt(l.z0)} mm · bez nakypření
            </small>
            <LayerPlaces
              layer={f!.layers[i]!}
              index={i}
              takeoff={l}
              tool={slabView.tool}
              setTool={slabView.setTool}
              save={(next) =>
                dispatch(setFoundation({ layers: f!.layers.map((x, k) => (k === i ? next : x)) }))
              }
            />
            <LayerSupply
              layer={f!.layers[i]!}
              volumeM3={l.volumeM3}
              save={(next) =>
                dispatch(setFoundation({ layers: f!.layers.map((x, k) => (k === i ? next : x)) }))
              }
            />
          </div>
        ))}
      </div>
      <div hidden={part !== 'strips'}>
        <FoundationExcavation tool={slabView.tool} setTool={slabView.setTool} />
      </div>
      <div hidden={part !== 'bill'}>
        <h4>{t('foundation.materials')}</h4>
        <FoundationReport onShow={onShow} />
        {p.foundation && (
          <Action
            onClick={() => {
              onClose();
              runFunction('budget.summary');
            }}
          >
            {t('finish.budget')}
          </Action>
        )}
        {foundationMeshes(p).some((x) => !x.done) && (
          <p data-testid="mesh-bill-note">{t('foundation.mesh.billNote')}</p>
        )}
        <p className="hint">{t('foundation.note')}</p>
        <FoundationOrders />
      </div>
    </section>
  );
}

interface Groups {
  picks: [Pick, string][];
  picked: (pick: Pick) => Id[];
}

function NewStrip({
  empty,
  picks,
  picked,
  draft,
  setDraft,
  drawing,
  setDrawing,
}: Groups & Draft & { empty: boolean }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [d, set] = useState({ name: '', widthMm: '', heightMm: '', pick: 'exterior' as Pick });
  const widthMm = toNumber(d.widthMm || 'x');
  const heightMm = toNumber(d.heightMm || 'x');
  const own = drawing?.stripId === null ? drawing : null;
  const axes = own?.axes ?? [];
  const wallIds = own ? [] : (draft ?? picked(d.pick));
  const ready =
    (wallIds.length > 0 || axes.length > 0) && !!d.name.trim() && widthMm > 0 && heightMm > 0;
  return (
    <form
      className="heat-fields"
      data-testid="strip-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        dispatch(
          saveFoundationStrip({
            name: d.name.trim(),
            widthMm,
            heightMm,
            wallIds,
            axes,
          }),
        );
        setDraft(null);
        setDrawing(null);
        set({ ...d, name: '', widthMm: '', heightMm: '' });
      }}
    >
      <div className="base-pick">
        <button
          type="button"
          className={draft === null && !empty ? 'primary' : ''}
          disabled={draft === null && empty}
          data-testid="base-import"
          onClick={() => {
            if (draft !== null) {
              setDraft(null);
              return;
            }
            const pick = picked(d.pick).length ? d.pick : 'both';
            set({ ...d, pick });
            setDraft(picked(pick));
          }}
        >
          {draft === null ? 'Převzít z půdorysu' : 'Zrušit ruční výběr'}
        </button>{' '}
        <button
          type="button"
          aria-pressed={!!own?.active}
          data-testid="strip-draw"
          onClick={() =>
            setDrawing(
              own?.active
                ? axes.length
                  ? { ...own, active: false }
                  : null
                : { stripId: null, axes, active: true },
            )
          }
        >
          {t(own?.active ? 'foundation.draw.stop' : 'foundation.draw.start')}
        </button>
        {own?.active && !axes.length && <p role="status">{t('foundation.draw.first')}</p>}
        {axes.length > 0 && (
          <p role="status">
            {t('foundation.draw.count', { n: axes.length })}{' '}
            <Action
              small
              onClick={() => setDrawing({ stripId: null, axes: axes.slice(0, -1), active: true })}
            >
              {t('foundation.draw.undo')}
            </Action>
          </p>
        )}
        {draft !== null && (
          <p role="status">
            Vybrané stěny · {wallIds.length}. Kliknutím v plánu stěny přidejte nebo odeberte.
            Uložíte tlačítkem Přidat pas.
          </p>
        )}
      </div>
      <label>
        {t('foundation.field.name')}
        <input
          value={d.name}
          placeholder={t('foundation.namePlaceholder')}
          data-testid="strip-new-name"
          onChange={(e) => set({ ...d, name: e.target.value })}
        />
      </label>
      {(['widthMm', 'heightMm'] as const).map((k) => (
        <label key={k}>
          {t(`foundation.field.${k}`)}
          <input
            inputMode="decimal"
            value={d[k]}
            data-testid={`strip-new-${k}`}
            onChange={(e) => set({ ...d, [k]: e.target.value })}
          />
        </label>
      ))}
      {!own && (
        <SelectField
          label={t('foundation.under')}
          value={d.pick}
          options={picks}
          testId="strip-new-pick"
          onChange={(v) => {
            set({ ...d, pick: v as Pick });
            if (draft !== null) setDraft(picked(v as Pick));
          }}
        />
      )}
      <button disabled={!ready} data-testid="strip-add">
        {t('foundation.addStrip')}
      </button>
    </form>
  );
}

function Strip({
  current,
  takeoff: x,
  walls,
  picks,
  picked,
  run,
  onRun,
  drawing,
  setDrawing,
}: Groups &
  Omit<Draft, 'draft' | 'setDraft'> & {
    run: Id | null;
    onRun: (id: Id | null) => void;
    current: boolean;
    takeoff: StripTakeoff;
    walls: { id: Id; type: WallType; thicknessMm: number; lengthMm: number }[];
  }) {
  const { t } = useTranslation();
  const { project: p, dispatch, batch } = useProjectStore();
  const { strip } = x;
  const save = (c: Partial<Omit<FoundationStrip, 'id'>>) =>
    dispatch(saveFoundationStrip({ id: strip.id, ...c }));
  const toggle = (id: Id, on: boolean) => {
    if (on) return save({ wallIds: [...strip.wallIds, id] });
    if (strip.wallIds.includes(id)) return save({ wallIds: strip.wallIds.filter((w) => w !== id) });
    const parts = strip.segments.filter((s) => s.wallId === id);
    return batch(
      parts.map((s) => removeFoundationSegment({ stripId: strip.id, id: s.id })),
      'foundation.removeSegment',
    );
  };
  // stěna rozdělená na úseky k pasu patří také
  const under = new Set([...strip.wallIds, ...x.runs.map((r) => r.wallId)]);
  const count = walls.filter((w) => under.has(w.id)).length;
  const active = drawing?.active && drawing.stripId === strip.id;
  return (
    <fieldset data-testid="foundation-strip" data-current={current}>
      <legend>{strip.name}</legend>
      <div className="heat-fields">
        <TextField
          label={t('foundation.field.name')}
          value={strip.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        {(['widthMm', 'heightMm'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.field.${k}`)}
            min={1}
            value={strip[k]}
            testId={`strip-${k}`}
            onCommit={(v) => save({ [k]: v })}
          />
        ))}
        <OptionalNumberField
          label={t('foundation.field.topMm')}
          min={-50000}
          value={strip.topMm}
          placeholder={t('foundation.underSlab')}
          testId="strip-top"
          onCommit={(topMm) => save({ topMm })}
        />
        <BottomField
          topMm={x.topMm}
          heightMm={strip.heightMm}
          testId="strip-bottomMm"
          save={save}
        />
        <TextField
          label={t('foundation.field.concrete')}
          value={strip.concrete}
          testId="strip-concrete"
          onCommit={(v) => save({ concrete: v.trim() })}
        />
        <OptionalNumberField
          label={t('foundation.field.rebarKgPerM')}
          min={0.01}
          value={strip.rebarKgPerM}
          placeholder={t('foundation.unset')}
          testId="strip-rebar"
          onCommit={(rebarKgPerM) => save({ rebarKgPerM })}
        />
        <OptionalNumberField
          label={t('foundation.field.stage')}
          integer
          min={1}
          max={99}
          value={strip.stage}
          placeholder={t('foundation.runs.together')}
          testId="strip-stage"
          onCommit={(stage) => save({ stage })}
        />
      </div>
      {strip.topMm === null && (
        <p className="hint">{t('foundation.topByType', { top: fmt(x.topMm) })}</p>
      )}
      {!strip.blocks && (
        <details open={!!strip.formwork || undefined}>
          <summary data-testid="strip-formwork-open">{t('foundation.formwork.title')}</summary>
          <p className="hint">{t('foundation.formwork.hint')}</p>
          <FormworkFields
            value={strip.formwork}
            testId="strip-formwork"
            onChange={(v) => save({ formwork: Object.values(v).includes(true) ? v : null })}
          />
        </details>
      )}
      <Blocks value={strip.blocks} save={(blocks) => save({ blocks })} />
      {strip.blocks && x.runs.length > 0 && <RefineStrip strip={strip} />}
      <details open={!count || undefined}>
        <summary data-testid="strip-walls">{t('foundation.walls', { n: count })}</summary>
        <div className="foundation-picks">
          {picks.map(([k, label]) => (
            <Action key={k} small onClick={() => save({ wallIds: picked(k) })}>
              {label}
            </Action>
          ))}
        </div>
        <ul className="foundation-walls">
          {walls.map((w) => (
            <li key={w.id}>
              <label>
                <input
                  type="checkbox"
                  checked={under.has(w.id)}
                  onChange={(e) => toggle(w.id, e.target.checked)}
                />
                {t(`wallType.${w.type}`)} · {fmt(w.lengthMm / 1000)} m · {fmt(w.thicknessMm)} mm
              </label>
            </li>
          ))}
        </ul>
      </details>
      <FoundationRuns takeoff={x} selected={run} onSelect={onRun} />
      <Action
        small
        aria-pressed={!!active}
        data-testid="strip-draw-more"
        onClick={() => setDrawing(active ? null : { stripId: strip.id, axes: [], active: true })}
      >
        {t(active ? 'foundation.draw.stop' : 'foundation.draw.add')}
      </Action>
      {active && <p role="status">{t('foundation.draw.next')}</p>}
      <p data-testid="strip-result">
        {[
          t('foundation.result.length', { v: fmt(x.lengthM) }),
          x.concreteM3 !== null
            ? t('foundation.result.concrete', { v: fmt(x.concreteM3) })
            : t('foundation.result.noFill'),
          strip.blocks && t('foundation.result.blocks', { n: fmt(x.blocks), rows: x.rows }),
          x.formworkM2 !== null && t('foundation.result.formwork', { v: fmt(x.formworkM2) }),
          x.rebarKg !== null &&
            !foundationRebar(p).strips.has(strip.id) &&
            t('foundation.result.rebar', { v: fmt(x.rebarKg, 1) }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <Action kind="danger" small onClick={() => dispatch(removeFoundationStrip({ id: strip.id }))}>
        {t('foundation.removeStrip')}
      </Action>
    </fieldset>
  );
}

const BLOCK_FIELDS = ['name', 'lengthMm', 'heightMm', 'concreteM3'] as const;
/** Ztracené bednění: uloží se až s názvem a rozměry tvarovky, beton na kus může chybět. */
function Blocks(props: {
  value: FoundationBlocks | null;
  save: (v: FoundationBlocks | null) => void;
}) {
  const { t } = useTranslation();
  const { value, save } = props;
  const [draft, set] = useState<Record<string, string> | null>(null);
  if (!value && !draft)
    return (
      <Action small onClick={() => set({})}>
        {t('foundation.useBlocks')}
      </Action>
    );
  if (value)
    return (
      <div className="heat-fields" data-testid="strip-blocks">
        <TextField
          label={t('foundation.block.name')}
          value={value.name}
          onCommit={(v) => v.trim() && save({ ...value, name: v.trim() })}
        />
        {(['lengthMm', 'heightMm'] as const).map((k) => (
          <NumberField
            key={k}
            label={t(`foundation.block.${k}`)}
            min={1}
            value={value[k]}
            onCommit={(v) => save({ ...value, [k]: v })}
          />
        ))}
        <OptionalNumberField
          label={t('foundation.block.concreteM3')}
          min={0.0001}
          value={value.concreteM3}
          placeholder={t('foundation.unset')}
          testId="strip-block-concrete"
          onCommit={(concreteM3) => save({ ...value, concreteM3 })}
        />
        <Action
          small
          onClick={() => {
            set(null);
            save(null);
          }}
        >
          {t('foundation.noBlocks')}
        </Action>
      </div>
    );
  const number = (k: string) => toNumber(draft?.[k]?.trim() || 'x');
  const fill = draft?.['concreteM3']?.trim() ? number('concreteM3') : null;
  const ready =
    !!draft?.['name']?.trim() &&
    number('lengthMm') > 0 &&
    number('heightMm') > 0 &&
    (fill === null || fill > 0);
  return (
    <form
      className="heat-fields"
      data-testid="strip-blocks-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        save({
          name: draft!['name']!.trim(),
          lengthMm: number('lengthMm'),
          heightMm: number('heightMm'),
          concreteM3: fill,
        });
        set(null);
      }}
    >
      {BLOCK_FIELDS.map((k) => (
        <label key={k}>
          {t(`foundation.block.${k}`)}
          <input
            {...(k === 'name' ? {} : { inputMode: 'decimal' as const })}
            value={draft?.[k] ?? ''}
            data-testid={`block-${k}`}
            onChange={(e) => set({ ...draft, [k]: e.target.value })}
          />
        </label>
      ))}
      <button disabled={!ready} data-testid="block-save">
        {t('foundation.saveBlocks')}
      </button>
      <Action small onClick={() => set(null)}>
        {t('foundation.noBlocks')}
      </Action>
    </form>
  );
}
