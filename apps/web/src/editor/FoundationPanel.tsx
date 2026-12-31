import {
  type Foundation,
  type FoundationBlocks,
  type FoundationStrip,
  type Id,
  type WallType,
  removeFoundationStrip,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import {
  type FoundationGap,
  type FoundationIssue,
  type FoundationTakeoff,
  type StripTakeoff,
  distance,
  floorWalls,
  foundationGaps,
  foundationTakeoff,
} from '@ed/geometry';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { showFoundationField, useFoundationNav } from '../foundationNav';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { EarthingPanel } from './EarthingPanel';
import { EditTable } from './EditTable';
import { NumberField, OptionalNumberField, TextField } from './fields';
import './services.css';
import './foundation.css';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const BEARING: WallType[] = ['exterior', 'loadBearing'];
/** Skupiny stěn, které jde pasu přiřadit najednou. */
const PICKS = ['exterior', 'loadBearing', 'both'] as const;
type Pick = (typeof PICKS)[number];

/** Pole panelu, které chybějící údaj doplní. */
const GAP_FIELD: Record<FoundationGap['step'], Partial<Record<FoundationGap['field'], string>>> = {
  strips: { concrete: 'strip-concrete', rebarKgPerM: 'strip-rebar', groundMm: 'foundation-ground' },
  blocks: { concrete: 'strip-concrete', rebarKgPerM: 'strip-rebar', concreteM3: 'block-fill' },
  gravel: {},
  mesh: { mesh: 'slab-mesh' },
  slab: { concrete: 'slab-concrete' },
};
/** Krok, ve kterém se nález řeší. */
export const issueStep = (p: { foundation?: Foundation | undefined }, x: FoundationIssue) =>
  x.code === 'noOutline'
    ? ('slab' as const)
    : p.foundation?.strips.find((s) => s.id === x.stripId)?.blocks
      ? ('blocks' as const)
      : ('strips' as const);

/** Stěny nejnižšího podlaží, nosné napřed. */
function useWalls(floorId: Id | null) {
  const p = useProjectStore((s) => s.project);
  return useMemo(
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
}

/** Nastavení kroku, nebo vlastnosti vybraného pasu. */
export function FoundationPanel() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { step, stripId, picking, field } = useFoundationNav();
  const takeoff = foundationTakeoff(p);
  const walls = useWalls(takeoff.floorId);
  const root = useRef<HTMLElement>(null);
  // kóta v řezu nebo chybějící údaj otevře svoje pole
  useEffect(() => {
    if (!field) return;
    const at = root.current?.querySelector<HTMLElement>(`[data-testid="${field.id}"]`);
    const input = at?.matches('input') ? at : at?.querySelector('input');
    useFoundationNav.setState({ field: null });
    if (!input) return;
    input.focus();
    (input as HTMLInputElement).select();
    input.scrollIntoView({ block: 'nearest' });
  }, [field]);
  if (step === 'earthing')
    return (
      <aside className="foundation-panel wide" ref={root} data-testid="foundation-panel">
        <EarthingPanel />
      </aside>
    );
  const blocks = step === 'blocks';
  const strips = takeoff.strips.filter((x) => !!x.strip.blocks === blocks);
  const selected =
    blocks || step === 'strips' ? strips.find((x) => x.strip.id === stripId) : undefined;
  const picked = (pick: Pick) =>
    walls
      .filter((w) => (pick === 'both' ? BEARING.includes(w.type) : w.type === pick))
      .map((w) => w.id);
  const picks = PICKS.map((k): [Pick, string] => [
    k,
    t(`foundation.pick.${k}`, { n: picked(k).length }),
  ]);
  const groups = { picks, picked };
  return (
    <aside className="foundation-panel" ref={root} data-testid="foundation-panel">
      <h3>{selected ? selected.strip.name : t(`foundation.step.${step}`)}</h3>
      <Problems takeoff={takeoff} stripId={selected?.strip.id ?? null} />
      {(step === 'strips' || blocks) &&
        (!walls.length ? (
          <p>{t('foundation.noWalls')}</p>
        ) : picking ? (
          <NewStrip key={step} {...groups} picking={picking} blocks={blocks} />
        ) : selected ? (
          <>
            <Action
              small
              onClick={() => useFoundationNav.setState({ stripId: null, wallId: null })}
            >
              {t('foundation.allStrips')}
            </Action>
            <Strip key={selected.strip.id} takeoff={selected} walls={walls} {...groups} />
          </>
        ) : (
          <>
            {!strips.length && (
              <p>{t(blocks ? 'foundation.noBlockStrips' : 'foundation.noStrips')}</p>
            )}
            <ul className="foundation-list" data-testid="foundation-strips">
              {strips.map((x) => (
                <li key={x.strip.id}>
                  <button
                    type="button"
                    onClick={() => useFoundationNav.setState({ stripId: x.strip.id, wallId: null })}
                  >
                    <strong>{x.strip.name}</strong>
                    <span>
                      {fmt(x.strip.widthMm)} × {fmt(x.strip.heightMm)} mm · {fmt(x.lengthM)} m
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Action
              kind={strips.length ? 'secondary' : 'primary'}
              data-testid="strip-start"
              onClick={() =>
                useFoundationNav.setState({ picking: picked('both'), mode: 'plan', stripId: null })
              }
            >
              {t(
                strips.length
                  ? 'foundation.addStrip'
                  : blocks
                    ? 'foundation.addBlocks'
                    : 'foundation.takeOver',
              )}
            </Action>
            {!blocks && <Ground />}
          </>
        ))}
      {step === 'gravel' && <Gravel />}
      {(step === 'slab' || step === 'mesh') && <Slab step={step} takeoff={takeoff} />}
      <p className="hint">{t(`foundation.stepHint.${step}`)}</p>
    </aside>
  );
}

/** Nálezy a nezadané údaje tohoto kroku; klepnutí vybere místo a pole. */
function Problems({ takeoff, stripId }: { takeoff: FoundationTakeoff; stripId: Id | null }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const step = useFoundationNav((s) => s.step);
  const names = new Map(p.foundation?.strips.map((s) => [s.id, s.name]));
  const mine = (id: Id | undefined) => !stripId || id === stripId;
  const issues = takeoff.issues.filter(
    (x) =>
      (issueStep(p, x) === step ||
        (x.code === 'noOutline' && (step === 'gravel' || step === 'mesh'))) &&
      mine(x.stripId),
  );
  const gaps = foundationGaps(p).filter((x) => x.step === step && mine(x.stripId));
  const text = (x: FoundationIssue) =>
    t(`foundation.issue.${x.code}`, {
      name: x.stripId ? names.get(x.stripId) : '',
      other: x.otherId ? names.get(x.otherId) : t('foundation.slab'),
      n: x.wallIds?.length ?? 0,
      volume: fmt(x.volumeM3 ?? 0, 3),
      floor: takeoff.floorId ? p.floors[takeoff.floorId]!.name : '',
    });
  return (
    <>
      {issues.length > 0 && (
        <ul className="foundation-gaps" data-testid="foundation-issues">
          {issues.map((x, i) => (
            <li key={i}>
              <button
                type="button"
                className="linklike"
                onClick={() =>
                  useFoundationNav.setState({
                    mode: 'plan',
                    picking: null,
                    ...(x.stripId && { stripId: x.stripId }),
                    wallId: x.wallIds?.[0] ?? null,
                  })
                }
              >
                {text(x)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {gaps.length > 0 && (
        <ul className="foundation-gaps" data-testid="foundation-gaps">
          {gaps.map((x, i) => (
            <li key={i}>
              <button
                type="button"
                className="linklike"
                onClick={() =>
                  showFoundationField(GAP_FIELD[x.step][x.field]!, { stripId: x.stripId ?? null })
                }
              >
                {t('foundation.gap', {
                  name: [
                    !stripId && x.stripId && names.get(x.stripId),
                    t(`foundation.gapField.${x.field}`),
                  ]
                    .filter(Boolean)
                    .join(': '),
                })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Ground() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  return (
    <>
      <h4>{t('foundation.excavation')}</h4>
      <div className="heat-fields">
        <OptionalNumberField
          label={t('foundation.field.groundMm')}
          min={-50000}
          value={p.foundation?.groundMm ?? null}
          placeholder={t('foundation.noExcavation')}
          testId="foundation-ground"
          onCommit={(groundMm) => dispatch(setFoundation({ groundMm }))}
        />
      </div>
    </>
  );
}

function Gravel() {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  return (
    <>
      <EditTable<Foundation['layers'][number]>
        testId="foundation-layers"
        columns={[
          { key: 'name', label: t('foundation.field.layer'), text: true },
          { key: 'thicknessMm', label: t('foundation.field.thicknessMm') },
        ]}
        rows={p.foundation?.layers ?? []}
        addLabel={t('foundation.addLayer')}
        onChange={(layers) => dispatch(setFoundation({ layers }))}
      />
      <Ground />
    </>
  );
}

function Slab({ step, takeoff }: { step: 'slab' | 'mesh'; takeoff: FoundationTakeoff }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const slab = p.foundation?.slab ?? null;
  const save = (c: Partial<NonNullable<Foundation['slab']>>) =>
    slab && dispatch(setFoundation({ slab: { ...slab, ...c } }));
  if (step === 'mesh' && !slab)
    return (
      <>
        <p>{t('foundation.meshNeedsSlab')}</p>
        <Action onClick={() => showFoundationField('slab-thickness', { step: 'slab' })}>
          {t('foundation.enterSlab')}
        </Action>
      </>
    );
  return (
    <>
      <div className="heat-fields" data-testid="foundation-slab">
        {step === 'slab' ? (
          <>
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
                  onCommit={(overhangMm) => save({ overhangMm })}
                />
                <TextField
                  label={t('foundation.field.concrete')}
                  value={slab.concrete}
                  testId="slab-concrete"
                  onCommit={(v) => save({ concrete: v.trim() })}
                />
              </>
            )}
          </>
        ) : (
          <>
            <TextField
              label={t('foundation.field.mesh')}
              value={slab!.mesh}
              testId="slab-mesh"
              onCommit={(v) => save({ mesh: v.trim() })}
            />
            {slab!.mesh && (
              <NumberField
                label={t('foundation.field.meshLayers')}
                integer
                min={1}
                max={4}
                value={slab!.meshLayers}
                testId="slab-mesh-layers"
                onCommit={(meshLayers) => save({ meshLayers })}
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
    </>
  );
}

interface Groups {
  picks: [Pick, string][];
  picked: (pick: Pick) => Id[];
}

const EMPTY = { name: '', widthMm: '', heightMm: '' };
/** Nový pas: stěny jsou zvýrazněné v půdorysu, klepnutím se přidají nebo odeberou. */
function NewStrip({ picks, picked, picking, blocks }: Groups & { picking: Id[]; blocks: boolean }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [d, set] = useState<Record<string, string>>(EMPTY);
  const number = (k: string) => toNumber(d[k]?.trim() || 'x');
  const block = blocks ? readBlock(d, 'block') : null;
  const ready =
    !!d['name']?.trim() &&
    number('widthMm') > 0 &&
    number('heightMm') > 0 &&
    picking.length > 0 &&
    (!blocks || !!block);
  const text = (k: string, label: string, testId: string, numeric = true) => (
    <label key={k}>
      {label}
      <input
        {...(numeric && { inputMode: 'decimal' as const })}
        value={d[k] ?? ''}
        data-testid={testId}
        onChange={(e) => set({ ...d, [k]: e.target.value })}
      />
    </label>
  );
  return (
    <form
      data-testid="strip-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        dispatch(
          saveFoundationStrip({
            name: d['name']!.trim(),
            widthMm: number('widthMm'),
            heightMm: number('heightMm'),
            wallIds: picking,
            blocks: block,
          }),
        );
        const strips = useProjectStore.getState().project.foundation?.strips;
        useFoundationNav.setState({ picking: null, stripId: strips?.at(-1)?.id ?? null });
      }}
    >
      <p role="status">{t('foundation.picking', { n: picking.length })}</p>
      <div className="foundation-picks">
        {picks.map(([k, label]) => (
          <Action
            key={k}
            small
            data-testid={`pick-${k}`}
            onClick={() => useFoundationNav.setState({ picking: picked(k) })}
          >
            {label}
          </Action>
        ))}
      </div>
      <div className="heat-fields">
        {text('name', t('foundation.field.name'), 'strip-new-name', false)}
        {(['widthMm', 'heightMm'] as const).map((k) =>
          text(k, t(`foundation.field.${k}`), `strip-new-${k}`),
        )}
        {blocks &&
          BLOCK_FIELDS.map((k) =>
            text(`block.${k}`, t(`foundation.block.${k}`), `block-${k}`, k !== 'name'),
          )}
      </div>
      <div className="heat-actions">
        <button className="ui-btn primary" disabled={!ready} data-testid="strip-add">
          {t('foundation.createStrip')}
        </button>
        <Action onClick={() => useFoundationNav.setState({ picking: null })}>
          {t('action.cancel')}
        </Action>
      </div>
    </form>
  );
}

function Strip({
  takeoff: x,
  walls,
  picks,
  picked,
}: Groups & {
  takeoff: StripTakeoff;
  walls: { id: Id; type: WallType; thicknessMm: number; lengthMm: number }[];
}) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const { strip } = x;
  const p = useProjectStore((s) => s.project);
  const z0 = foundationTakeoff(p).pieces.find((q) => q.stripId === strip.id)?.z0;
  const save = (c: Partial<Omit<FoundationStrip, 'id'>>) =>
    dispatch(saveFoundationStrip({ id: strip.id, ...c }));
  const toggle = (id: Id, on: boolean) =>
    save({ wallIds: on ? [...strip.wallIds, id] : strip.wallIds.filter((w) => w !== id) });
  const count = strip.wallIds.filter((id) => walls.some((w) => w.id === id)).length;
  return (
    <div data-testid="foundation-strip">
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
        {z0 !== undefined && (
          <NumberField
            label={t('foundation.field.bottomMm')}
            min={-50000}
            value={z0}
            origin="derived"
            testId="strip-bottom"
            onCommit={(v) => save({ topMm: v + strip.heightMm })}
          />
        )}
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
      </div>
      <Blocks
        value={strip.blocks}
        save={(blocks) => {
          save({ blocks });
          // pas se stěhuje do kroku, kam po změně patří
          useFoundationNav.setState({ step: blocks ? 'blocks' : 'strips' });
        }}
      />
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
                  checked={strip.wallIds.includes(w.id)}
                  onChange={(e) => toggle(w.id, e.target.checked)}
                />
                {t(`wallType.${w.type}`)} · {fmt(w.lengthMm / 1000)} m · {fmt(w.thicknessMm)} mm
              </label>
            </li>
          ))}
        </ul>
      </details>
      <p data-testid="strip-result">
        {[
          t('foundation.result.length', { v: fmt(x.lengthM) }),
          x.concreteM3 !== null
            ? t('foundation.result.concrete', { v: fmt(x.concreteM3) })
            : t('foundation.result.noFill'),
          strip.blocks && t('foundation.result.blocks', { n: fmt(x.blocks), rows: x.rows }),
          x.rebarKg !== null && t('foundation.result.rebar', { v: fmt(x.rebarKg, 1) }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <Action
        kind="danger"
        small
        onClick={() => {
          dispatch(removeFoundationStrip({ id: strip.id }));
          useFoundationNav.setState({ stripId: null, wallId: null });
        }}
      >
        {t('foundation.removeStrip')}
      </Action>
    </div>
  );
}

const BLOCK_FIELDS = ['name', 'lengthMm', 'heightMm', 'concreteM3'] as const;
/** Tvarovka z formuláře; null, dokud chybí název nebo rozměr. Beton na kus může chybět. */
function readBlock(d: Record<string, string>, prefix: string): FoundationBlocks | null {
  const raw = (k: string) => d[`${prefix}.${k}`]?.trim() ?? '';
  const number = (k: string) => toNumber(raw(k) || 'x');
  const [lengthMm, heightMm] = [number('lengthMm'), number('heightMm')];
  const concreteM3 = raw('concreteM3') ? number('concreteM3') : null;
  return raw('name') && lengthMm > 0 && heightMm > 0 && (concreteM3 === null || concreteM3 > 0)
    ? { name: raw('name'), lengthMm, heightMm, concreteM3 }
    : null;
}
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
          testId="block-fill"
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
  const block = readBlock(draft ?? {}, 'block');
  return (
    <form
      className="heat-fields"
      data-testid="strip-blocks-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!block) return;
        save(block);
        set(null);
      }}
    >
      {BLOCK_FIELDS.map((k) => (
        <label key={k}>
          {t(`foundation.block.${k}`)}
          <input
            {...(k === 'name' ? {} : { inputMode: 'decimal' as const })}
            value={draft?.[`block.${k}`] ?? ''}
            data-testid={`block-${k}`}
            onChange={(e) => set({ ...draft, [`block.${k}`]: e.target.value })}
          />
        </label>
      ))}
      <button disabled={!block} data-testid="block-save">
        {t('foundation.saveBlocks')}
      </button>
      <Action small onClick={() => set(null)}>
        {t('foundation.noBlocks')}
      </Action>
    </form>
  );
}
