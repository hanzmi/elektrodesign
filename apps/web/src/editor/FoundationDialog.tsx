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
import { foundationLines } from '@ed/electrical';
import {
  type FoundationIssue,
  type StripTakeoff,
  distance,
  floorWalls,
  foundationTakeoff,
  lowestFloorId,
} from '@ed/geometry';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomRow } from '../bomView';
import { runFunction } from '../functions';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { Window, WindowHead } from '../ui/window';
import { EditTable } from './EditTable';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';
import './foundation.css';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const BEARING: WallType[] = ['exterior', 'loadBearing'];
/** Skupiny stěn, které jde pasu přiřadit najednou. */
const PICKS = ['exterior', 'loadBearing', 'both'] as const;
type Pick = (typeof PICKS)[number];

/** Základové pasy, deska a vrstvy pod ní, výkop a výkaz materiálu. */
export function FoundationDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const floorId = lowestFloorId(p);
  const f = p.foundation;
  const takeoff = foundationTakeoff(p);
  const lines = useMemo(() => foundationLines(p), [p]);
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
  const names = new Map(f?.strips.map((s) => [s.id, s.name]));
  const issueText = (x: FoundationIssue) =>
    t(`foundation.issue.${x.code}`, {
      name: x.stripId ? names.get(x.stripId) : '',
      n: x.wallIds?.length ?? 0,
      floor: floorId ? p.floors[floorId]!.name : '',
    });
  const slab = f?.slab ?? null;
  const setSlab = (c: Partial<NonNullable<Foundation['slab']>>) =>
    slab && dispatch(setFoundation({ slab: { ...slab, ...c } }));

  return (
    <Window
      className="services foundation"
      label={t('foundation.title')}
      kind="live"
      onClose={onClose}
    >
      <WindowHead>
        <Action
          small
          reason={f ? undefined : t('foundation.nothing')}
          onClick={() => {
            onClose();
            if (floorId) useNavStore.setState({ model3: { floorId, focus: null } });
          }}
        >
          {t('foundation.show3d')}
        </Action>
      </WindowHead>
      <p className="hint">{t('foundation.hint')}</p>
      {takeoff.issues.length > 0 && (
        <ul data-testid="foundation-issues">
          {takeoff.issues.map((x, i) => (
            <li key={i}>{issueText(x)}</li>
          ))}
        </ul>
      )}
      <h4>{t('foundation.strips')}</h4>
      {!walls.length ? (
        <p>{t('foundation.noWalls')}</p>
      ) : (
        <>
          {takeoff.strips.map((x) => (
            <Strip key={x.strip.id} takeoff={x} walls={walls} picks={picks} picked={picked} />
          ))}
          <NewStrip picks={picks} picked={picked} />
        </>
      )}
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
            <TextField
              label={t('foundation.field.mesh')}
              value={slab.mesh}
              testId="slab-mesh"
              onCommit={(v) => setSlab({ mesh: v.trim() })}
            />
            {slab.mesh && (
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
      <h4>{t('foundation.excavation')}</h4>
      <div className="heat-fields">
        <OptionalNumberField
          label={t('foundation.field.groundMm')}
          min={-50000}
          value={f?.groundMm ?? null}
          placeholder={t('foundation.noExcavation')}
          testId="foundation-ground"
          onCommit={(groundMm) => dispatch(setFoundation({ groundMm }))}
        />
      </div>
      <h4>{t('foundation.materials')}</h4>
      {!lines.length ? (
        <p>{t('foundation.nothing')}</p>
      ) : (
        <>
          <table className="ui-table" data-testid="foundation-materials">
            <thead>
              <tr>
                <th>{t('budget.item')}</th>
                <th>{t('finish.qty')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const { name, unit } = bomRow(p, l, t);
                return (
                  <tr key={l.key}>
                    <td>{name}</td>
                    <td>
                      {fmt(l.qty)} {unit}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Action
            onClick={() => {
              onClose();
              runFunction('budget.summary');
            }}
          >
            {t('finish.budget')}
          </Action>
        </>
      )}
      <p className="hint">{t('foundation.note')}</p>
    </Window>
  );
}

interface Groups {
  picks: [Pick, string][];
  picked: (pick: Pick) => Id[];
}

function NewStrip({ picks, picked }: Groups) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const [d, set] = useState({ name: '', widthMm: '', heightMm: '', pick: 'exterior' as Pick });
  const widthMm = toNumber(d.widthMm || 'x');
  const heightMm = toNumber(d.heightMm || 'x');
  const ready = !!d.name.trim() && widthMm > 0 && heightMm > 0;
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
            wallIds: picked(d.pick),
          }),
        );
        set({ ...d, name: '', widthMm: '', heightMm: '' });
      }}
    >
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
      <SelectField
        label={t('foundation.under')}
        value={d.pick}
        options={picks}
        testId="strip-new-pick"
        onChange={(v) => set({ ...d, pick: v as Pick })}
      />
      <button disabled={!ready} data-testid="strip-add">
        {t('foundation.addStrip')}
      </button>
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
  const save = (c: Partial<Omit<FoundationStrip, 'id'>>) =>
    dispatch(saveFoundationStrip({ id: strip.id, ...c }));
  const toggle = (id: Id, on: boolean) =>
    save({ wallIds: on ? [...strip.wallIds, id] : strip.wallIds.filter((w) => w !== id) });
  const count = strip.wallIds.filter((id) => walls.some((w) => w.id === id)).length;
  return (
    <fieldset data-testid="foundation-strip">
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
      <Blocks value={strip.blocks} save={(blocks) => save({ blocks })} />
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
